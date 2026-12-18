import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Job, ManualChange, PlaceFacts, Proposal, StopIssue, TripView, VersionSummary } from '@waymark/contracts'
import { localConfig } from '../config.js'
import { openDatabase, seedDemo } from '../db/index.js'
import { buildServer } from '../http/server.js'
import fixture from '../../../../fixtures/trip-view.json' with { type: 'json' }
import { manualPreview } from './manual.js'
import { seedReviewDemo } from './seed-proposal.js'
import { TripError } from './service.js'

const root = '/api/v1/trips/taipei'
const at = (date: string, time: string) => `${date}T${time}:00+08:00`
const d1 = '2026-11-20', d2 = '2026-11-21', d3 = '2026-11-22'
type Lookup = (placeId: string, date: string, zone: string) => Promise<PlaceFacts>

// The sample trip: v1 accepted (Day 1 station, Day 2 Tamsui, Day 3 lunch, split, meetup), Mia's p7 pending, Alex signed in.
function kit(t: TestContext, facts?: Lookup) {
  const db = openDatabase(':memory:')
  seedDemo(db)
  seedReviewDemo(db)
  const expiresAt = Date.now() + 60_000
  const built = buildServer(db, {
    config: localConfig({ devSessions: true }),
    demoSessions: new Map([['member', { memberId: 'alex', expiresAt }], ['mia', { memberId: 'mia', expiresAt }], ['outsider', { memberId: 'guest', expiresAt }]]),
    facts: facts && (() => facts),
    // The day before the sample trip: Google's week of opening hours covers all three of its days.
    now: () => Date.parse('2026-11-19T12:00:00+08:00'),
  })
  const app = built.app
  t.after(async () => { await built.queue.stop(); await app.close(); db.close() })
  let n = 0
  const as = (token: string) => ({ authorization: 'Bearer ' + token })
  const get = (path: string, token = 'member') => app.inject({ url: root + path, headers: as(token) })
  const post = (payload: object, key = 'k' + ++n, token = 'member') =>
    app.inject({ method: 'POST', url: root + '/commands', headers: { ...as(token), 'idempotency-key': key }, payload })
  const view = async () => (await get('')).json<TripView>()
  async function manual(changes: ManualChange[], options: { replaces?: string; key?: string; base?: { planVersion: number; memoryRevision: number }; token?: string } = {}) {
    // A member's own change is applied at once, so the next one is based on the version that made: the current one, unless a test says otherwise.
    const base = options.base ?? { planVersion: (await view()).accepted?.version ?? 0, memoryRevision: 4 }
    const response = await post({ kind: 'plan', base, request: { kind: 'manual', changes },
      ...(options.replaces && { replacesProposalId: options.replaces }) }, options.key, options.token)
    assert.equal(response.statusCode, 202, response.body)
    return (await get('/jobs/' + response.json<{ jobId: string }>().jobId)).json<Job>()
  }
  async function propose(changes: ManualChange[], options: Parameters<typeof manual>[1] = {}) {
    const job = await manual(changes, options)
    assert.ok(job.status === 'succeeded' && job.result.kind === 'proposal', JSON.stringify(job))
    return (await get('/proposals/' + job.result.proposalId)).json<Proposal>()
  }
  async function refused(changes: ManualChange[], options: Parameters<typeof manual>[1] = {}): Promise<StopIssue[]> {
    const job = await manual(changes, options)
    assert.ok(job.status === 'failed', JSON.stringify(job))
    assert.equal(job.error.code, 'INFEASIBLE')
    assert.ok(job.error.details?.issues.length, 'a refusal names what is wrong')
    return job.error.details.issues
  }
  const apply = async (proposalId: string, key = 'apply-' + proposalId) => {
    const response = await post({ kind: 'decide', proposalId, action: 'apply' }, key)
    assert.equal(response.statusCode, 200, response.body)
    return response.json<TripView>()
  }
  return { db, app, get, post, view, manual, propose, refused, apply }
}

const codes = (issues: StopIssue[]) => issues.map(issue => issue.code)

// ---- Task 3: move a stop to another day ----

test('move_stop takes a stop off its day and puts it on another, keeping its identity, in one proposal', async t => {
  const api = kit(t)
  const proposal = await api.propose([{ kind: 'move_stop', stopId: 's2', toDate: d1, start: at(d1, '14:00'), end: at(d1, '15:15') }])
  const [one, two] = proposal.preview.days
  assert.deepEqual(one.stops.map(stop => stop.id), ['s1', 's2'])
  assert.deepEqual([one.stops[1].start, one.stops[1].end], [at(d1, '14:00'), at(d1, '15:15')])
  assert.deepEqual(one.stops[1].sourceIds, ['m0', 'm1'])
  assert.deepEqual(two.stops, [])
  assert.equal(proposal.differences.length, 1)
  assert.match(proposal.differences[0], /^Day 1 · Move Tamsui Old Street from Day 2, 14:00–15:15$/)
  // A member's own change is applied at once: it is already the accepted version, with nothing left to press.
  assert.equal(proposal.status, 'accepted')
  const applied = await api.view()
  assert.equal(applied.accepted?.version, 2)
  assert.deepEqual(applied.pending.map(item => item.id), [])
  assert.deepEqual(applied.accepted?.itinerary.days[0].stops.map(stop => stop.id), ['s1', 's2'])
  assert.deepEqual(applied.accepted?.itinerary.days[1].stops, [])
})

test('move_stop drops the legs of the stop it moves and refuses what remove_stop and add_stop refuse', async t => {
  const api = kit(t)
  // Moving the stop after lunch on Day 3 is not allowed: the split and the meetup stay.
  for (const stopId of ['sLunch', 'sMeet']) {
    const issues = await api.refused([{ kind: 'move_stop', stopId, toDate: d1, start: at(d1, '14:00'), end: at(d1, '14:30') }])
    assert.deepEqual(codes(issues), ['PROTECTED_STOP'])
    assert.equal(issues[0].stopId, stopId)
    assert.equal(issues[0].date, d3)
  }
  // A stop of one group of the split belongs to those members only.
  assert.deepEqual(codes(await api.refused([{ kind: 'move_stop', stopId: 's101', toDate: d1, start: at(d1, '14:00'), end: at(d1, '15:00') }])), ['PROTECTED_STOP'])
  // Outside the trip, onto an overlap, onto the same day, and an unknown stop.
  assert.deepEqual(codes(await api.refused([{ kind: 'move_stop', stopId: 's2', toDate: '2026-12-01', start: at('2026-12-01', '14:00'), end: at('2026-12-01', '15:00') }])), ['OUTSIDE_TRIP'])
  const overlap = await api.refused([{ kind: 'move_stop', stopId: 's2', toDate: d1, start: at(d1, '10:05'), end: at(d1, '11:00') }])
  assert.equal(overlap[0].code, 'OVERLAP')
  assert.equal(overlap[0].stopId, 's2')
  assert.equal(overlap[0].otherStopId, 's1')
  assert.match(overlap[0].message, /Tamsui Old Street 10:05–11:00 starts before Taipei Main Station 10:00–10:15 ends/)
  assert.deepEqual(codes(await api.refused([{ kind: 'move_stop', stopId: 's2', toDate: d2, start: at(d2, '14:00'), end: at(d2, '15:00') }])), ['NO_CHANGE'])
  assert.deepEqual(codes(await api.refused([{ kind: 'move_stop', stopId: 'nope', toDate: d1, start: at(d1, '14:00'), end: at(d1, '15:00') }])), ['UNKNOWN_STOP'])
  // The parser wants real fields.
  for (const bad of [{ kind: 'move_stop', stopId: 's2', toDate: d1 }, { kind: 'move_stop', stopId: 's2', toDate: 'tomorrow', start: at(d1, '14:00'), end: at(d1, '15:00') }]) {
    const response = await api.post({ kind: 'plan', base: { planVersion: 1, memoryRevision: 4 }, request: { kind: 'manual', changes: [bad] } })
    assert.equal(response.statusCode, 422)
    assert.equal(response.json().error.code, 'INVALID_INPUT')
  }
  // Last, because a change a member makes is applied at once: day 3's first stop moves, and its leg to lunch goes with it.
  const moved = await api.propose([{ kind: 'move_stop', stopId: 'sMemorial', toDate: d2, start: at(d2, '14:00'), end: at(d2, '15:00') }], { key: 'memorial' })
  assert.deepEqual(moved.preview.days[2].legs, [])
  assert.deepEqual(moved.preview.days[1].stops.map(stop => stop.id), ['s2', 'sMemorial'])
})

test('proposal differences are worded in day numbers and trip-local clock times, never dates or ISO timestamps', async t => {
  const api = kit(t)
  const lines = [
    ...(await api.propose([{ kind: 'retime_day', date: d3, departAt: at(d3, '10:00') }, { kind: 'retime', stopId: 'sLunch', start: at(d3, '12:30'), end: at(d3, '13:00') },
      { kind: 'add_stop', date: d1, candidateId: 'bopiliao', start: at(d1, '14:00'), end: at(d1, '14:40') }, { kind: 'remove_stop', stopId: 'sMemorial' }])).differences,
    ...(await api.propose([twoGroups()], { key: 'split' })).differences,
    // The seeded proposal closed when the first change was applied, but it keeps its words.
    ...(await api.get('/proposals/p7')).json<Proposal>().differences,
  ]
  assert.ok(lines.includes('Day 3 departure 08:30 → 10:00'), lines.join('\n'))
  assert.ok(lines.includes('Day 3 · Change Ximending · Lunch 12:15–12:45 → 12:30–13:00'), lines.join('\n'))
  assert.ok(lines.includes('Day 1 · Add Bopiliao Historic Block 14:00–14:40'), lines.join('\n'))
  assert.ok(lines.includes('Day 3 · Remove Chiang Kai-shek Memorial Hall'), lines.join('\n'))
  for (const line of lines) assert.doesNotMatch(line, /\d{4}-\d{2}-\d{2}|T\d{2}:\d{2}/, line)
})

// ---- Task 4: manual split ----

const station = (start: string, end: string) => ({ candidateId: 'station', start: at(d2, start), end: at(d2, end) })
function twoGroups(overrides: Partial<Extract<ManualChange, { kind: 'split_day' }>> = {}): ManualChange {
  return {
    kind: 'split_day', date: d2, afterStopId: 's2',
    branches: [
      { memberIds: ['mia', 'alex'], stops: [{ candidateId: 'bopiliao', start: at(d2, '14:00'), end: at(d2, '14:40') }] },
      { memberIds: ['ben', 'yuki'], stops: [{ candidateId: 'dihua', start: at(d2, '14:00'), end: at(d2, '14:45') }] },
    ],
    meeting: station('16:00', '16:15'), ...overrides,
  }
}

test('split_day makes the same split structure the planner makes, and unsplitting merges the day back', async t => {
  const api = kit(t)
  const proposal = await api.propose([twoGroups()])
  const day = proposal.preview.days[1]
  assert.ok(day.split)
  const meet = day.stops[1]
  assert.equal(meet.candidateId, 'station')
  assert.deepEqual(day.stops.map(stop => stop.id), ['s2', meet.id])
  assert.equal(day.split.afterStopId, 's2')
  assert.equal(day.split.meetingStopId, meet.id)
  const [first, second] = day.split.branches
  assert.deepEqual(first.memberIds, ['mia', 'alex'])
  assert.deepEqual(second.stops.map(stop => stop.candidateId), ['dihua'])
  // Each group's legs run split stop -> its stops -> meetup, with unknown times; the whole-group legs skip the split pair.
  assert.deepEqual(first.legs.map(leg => [leg.fromStopId, leg.toStopId, leg.minutes]), [['s2', first.stops[0].id, null], [first.stops[0].id, meet.id, null]])
  assert.deepEqual(day.legs, [])
  assert.match(proposal.differences.join('\n'), /Day 2 · Split after Tamsui Old Street: Mia \+ Alex \| Ben \+ Yuki; meet at Taipei Main Station 16:00/)
  assert.match(proposal.differences.join('\n'), /Add Bopiliao Historic Block/)
  assert.equal((await api.view()).accepted?.version, 2)
  // Version 2 as the base: merge back. The branch stops go (they stay candidates), the meetup stays a whole-group stop, a direct leg is back.
  const merged = await api.propose([{ kind: 'split', date: d2, split: null }], { base: { planVersion: 2, memoryRevision: 4 }, key: 'merge' })
  const back = merged.preview.days[1]
  assert.equal(back.split, null)
  assert.deepEqual(back.stops.map(stop => stop.candidateId), ['tamsui', 'station'])
  assert.deepEqual(back.legs.map(leg => [leg.fromStopId, leg.toStopId]), [['s2', meet.id]])
  assert.match(merged.differences.join('\n'), /Day 2 · Merge the groups back into one/)
  assert.match(merged.differences.join('\n'), /Remove Bopiliao Historic Block/)
})

test('split_day can meet at a whole-group stop that is already there, and a full Day.split is accepted too', async t => {
  const api = kit(t)
  // Day 2 gets a station stop first (version 2), then the split names it as the meetup (version 3).
  const withStation = await api.propose([{ kind: 'add_stop', date: d2, candidateId: 'station', start: at(d2, '16:00'), end: at(d2, '16:15') }])
  const meetId = withStation.preview.days[1].stops[1].id
  const named = await api.propose([twoGroups({ meeting: { stopId: meetId } })], { key: 'named' })
  assert.equal(named.preview.days[1].split?.meetingStopId, meetId)
  assert.equal(named.preview.days[1].stops.length, 2)

  // The full structure the planner stores (client-chosen IDs): merge Day 3, then split it again with another meetup time.
  const resplit = await api.propose([
    { kind: 'split', date: d3, split: null },
    { kind: 'split', date: d3, split: {
      afterStopId: 'sLunch', meetingStopId: 'sMeet', branches: [
        { memberIds: ['mia'], stops: [{ id: 'x1', candidateId: 'taipei101', start: at(d3, '13:25'), end: at(d3, '14:30'), sourceIds: [] }], legs: [] },
        { memberIds: ['alex', 'ben', 'yuki'], stops: [{ id: 'x2', candidateId: 'longshan', start: at(d3, '13:00'), end: at(d3, '14:00'), sourceIds: [] }], legs: [] },
      ] } },
  ], { key: 'resplit' })
  const day = resplit.preview.days[2]
  assert.deepEqual(day.split?.branches.map(branch => branch.memberIds), [['mia'], ['alex', 'ben', 'yuki']])
  assert.deepEqual(day.split?.branches.map(branch => branch.stops[0].id), ['x1', 'x2'])
  assert.deepEqual(day.split?.branches[0].legs.map(leg => leg.toStopId), ['x1', 'sMeet'])
  assert.match(resplit.differences.join('\n'), /Day 3 · Change the split after Ximending · Lunch: Mia \| Alex \+ Ben \+ Yuki; meet at Taipei Main Station 16:00/)
})

test('a split is refused with the problem named: members, group count, times, an existing split', async t => {
  const api = kit(t)
  const branches = twoGroups().kind === 'split_day' ? (twoGroups() as Extract<ManualChange, { kind: 'split_day' }>).branches : []
  const [a, b] = branches
  const only = (issues: StopIssue[]) => codes(issues)
  assert.deepEqual(only(await api.refused([twoGroups({ branches: [a] })])), ['TOO_FEW_GROUPS'])
  assert.deepEqual(only(await api.refused([twoGroups({ branches: [a, b, b] })])), ['TOO_MANY_GROUPS'])
  // Yuki goes with nobody; Ben is in both; a stranger is not a member.
  const missing = await api.refused([twoGroups({ branches: [a, { ...b, memberIds: ['ben'] }] })])
  assert.deepEqual(only(missing), ['MEMBER_UNASSIGNED'])
  assert.match(missing[0].message, /Yuki/)
  assert.deepEqual(only(await api.refused([twoGroups({ branches: [{ ...a, memberIds: ['mia', 'alex', 'ben'] }, b] })])), ['MEMBER_IN_BOTH_GROUPS'])
  assert.deepEqual(only(await api.refused([twoGroups({ branches: [a, { ...b, memberIds: ['ben', 'yuki', 'zed'] }] })])), ['NOT_A_MEMBER'])
  assert.deepEqual(only(await api.refused([twoGroups({ branches: [a, { ...b, memberIds: [] }] })])).includes('TOO_FEW_GROUPS'), true)
  // The meetup is before the groups finish, a group's stops overlap, a group starts before the split stop ends.
  const early = await api.refused([twoGroups({ meeting: station('14:20', '14:30') })])
  assert.ok(early.some(issue => issue.code === 'PAST_MEETUP' && issue.date === d2 && issue.stopId))
  assert.match(early.find(issue => issue.code === 'PAST_MEETUP')!.message, /runs past the meetup at Taipei Main Station 14:20–14:30/)
  const clash = await api.refused([twoGroups({ branches: [{ ...a, stops: [
    { candidateId: 'bopiliao', start: at(d2, '14:00'), end: at(d2, '14:40') }, { candidateId: 'dihua', start: at(d2, '14:30'), end: at(d2, '15:00') }] }, b] })])
  assert.deepEqual(only(clash), ['OVERLAP'])
  assert.match(clash[0].message, /Dihua Street 14:30–15:00 starts before Bopiliao Historic Block 14:00–14:40 ends/)
  const tooSoon = await api.refused([twoGroups({ branches: [{ ...a, stops: [{ candidateId: 'bopiliao', start: at(d2, '13:00'), end: at(d2, '13:30') }] }, b] })])
  assert.deepEqual(only(tooSoon), ['OVERLAP'])
  assert.match(tooSoon[0].message, /starts before the groups split after Tamsui Old Street 12:00–13:15/)
  assert.deepEqual(only(await api.refused([twoGroups({ branches: [{ ...a, stops: [{ candidateId: 'nope', start: at(d2, '14:00'), end: at(d2, '14:30') }] }, b] })])), ['UNRESOLVED_PLACE'])
  // Day 3 is split already; an unknown split stop; the meetup stop is not the one right after.
  assert.deepEqual(only(await api.refused([twoGroups({ date: d3, afterStopId: 'sLunch', meeting: { stopId: 'sMeet' } })])), ['ALREADY_SPLIT'])
  assert.deepEqual(only(await api.refused([twoGroups({ afterStopId: 'nope' })])), ['UNKNOWN_STOP'])
  assert.deepEqual(only(await api.refused([{ kind: 'split', date: d2, split: null }])), ['NO_CHANGE'])
  const nothing = await api.refused([twoGroups({ branches: [{ ...a, stops: [] }, { ...b, stops: [] }] })])
  assert.deepEqual(only(nothing), ['BAD_SPLIT'])
  // Nothing was recorded as a proposal by any of that.
  assert.deepEqual((await api.view()).pending.map(proposal => proposal.id), ['p7'])
  // The parser: shape errors are INVALID_INPUT, and the full structure must have two groups.
  for (const bad of [{ kind: 'split_day', date: d2, afterStopId: 's2', branches: 'x', meeting: { stopId: 'a' } },
    { kind: 'split_day', date: d2, afterStopId: 's2', branches: [], meeting: {} }, { kind: 'split', date: d2 }, { kind: 'split', date: d2, split: { afterStopId: 'a', meetingStopId: 'b', branches: [] } }]) {
    const response = await api.post({ kind: 'plan', base: { planVersion: 1, memoryRevision: 4 }, request: { kind: 'manual', changes: [bad] } })
    assert.equal(response.statusCode, 422, JSON.stringify(bad))
    assert.equal(response.json().error.code, 'INVALID_INPUT')
  }
})

// ---- Task 5: structured feedback and opening hours ----

test('an infeasible manual change answers with every problem, naming the stops, times and days', async t => {
  const api = kit(t)
  const issues = await api.refused([
    { kind: 'add_stop', date: d2, candidateId: 'bopiliao', start: at(d2, '12:30'), end: at(d2, '13:30') },
    { kind: 'add_stop', date: d2, candidateId: 'dihua', start: at(d2, '14:00'), end: at(d2, '13:00') },
  ])
  assert.deepEqual(codes(issues), ['OVERLAP', 'ENDS_BEFORE_START'])
  assert.ok(issues.every(issue => issue.date === d2 && issue.stopId))
  assert.equal(issues[0].otherStopId, 's2')
  assert.match(issues[0].message, /Bopiliao Historic Block 12:30–13:30 starts before Tamsui Old Street 12:00–13:15 ends/)
  assert.deepEqual((await api.view()).pending.map(proposal => proposal.id), ['p7'], 'a refusal leaves no proposal')
  // The job keeps the details too, so reading it later says the same.
  const job = await api.manual([{ kind: 'add_stop', date: d2, candidateId: 'bopiliao', start: at(d2, '12:30'), end: at(d2, '13:30') }], { key: 'again' })
  assert.ok(job.status === 'failed' && job.error.details?.issues[0].code === 'OVERLAP')
  assert.match(job.error.message, /starts before Tamsui Old Street/)
})

test('too little travel time is an issue on the stop you would arrive late at, with both stops named', () => {
  const view = fixture as TripView
  const itinerary = structuredClone(view.accepted!.itinerary)
  itinerary.days[2].split!.branches[0].legs[1].minutes = 45
  try {
    manualPreview(view, itinerary, [{ kind: 'retime', stopId: 's101', start: at(d3, '14:30'), end: at(d3, '15:30') }])
    assert.fail('expected a refusal')
  } catch (error) {
    assert.ok(error instanceof TripError && error.code === 'INFEASIBLE')
    const issues = error.details!.issues
    assert.deepEqual(issues.map(issue => issue.code), ['TRAVEL_TIME'])
    assert.equal(issues[0].stopId, 'sMeet')
    assert.equal(issues[0].otherStopId, 's101')
    assert.equal(issues[0].date, d3)
    assert.match(issues[0].message, /not enough time to get from Taipei 101 Observatory to Taipei Main Station: it takes 45 min, but only 30 min are left between 15:30 and 16:00/i)
    assert.deepEqual(error.body().error.details, { issues })
  }
})

const closedAndOpen: Lookup = async placeId => {
  if (placeId === 'ChIJ3bYX0KipQjQR6Q_UrbthM_8') {
    return { placeId, openingIntervals: [{ start: new Date(at(d2, '06:00')).toISOString(), end: new Date(at(d2, '18:00')).toISOString() }] }
  }
  if (placeId === 'ChIJeXELiROpQjQR1REJMdOO8Xo') return { placeId, openingIntervals: [] }
  if (placeId === 'ChIJCd7n16ipQjQRihzEWF4z6Pg') return { placeId, openingIntervals: null }
  throw new Error('Places timed out')
}

test('manual changes check opening hours: closed or outside hours is a warning on that stop, never a refusal', async t => {
  const asked: string[] = []
  const api = kit(t, async (placeId, date, zone) => { asked.push(placeId + '|' + date); return closedAndOpen(placeId, date, zone) })
  const proposal = await api.propose([
    { kind: 'add_stop', date: d2, candidateId: 'bopiliao', start: at(d2, '19:00'), end: at(d2, '19:45') },
    { kind: 'add_stop', date: d2, candidateId: 'dihua', start: at(d2, '14:00'), end: at(d2, '14:45') },
    { kind: 'add_stop', date: d2, candidateId: 'longshan', start: at(d2, '15:00'), end: at(d2, '15:45') },
  ])
  const byCode = Object.fromEntries(proposal.warnings.map(warning => [warning.code, warning]))
  assert.deepEqual(Object.keys(byCode).sort(), ['HOURS_UNKNOWN', 'OUTSIDE_HOURS', 'PLACE_CLOSED'])
  const stops = proposal.preview.days[1].stops
  const stopOf = (candidateId: string) => stops.find(stop => stop.candidateId === candidateId)!.id
  // Every warning points at its row, and carries the day.
  assert.equal(byCode.OUTSIDE_HOURS.stopId, stopOf('bopiliao'))
  assert.equal(byCode.PLACE_CLOSED.stopId, stopOf('dihua'))
  assert.equal(byCode.HOURS_UNKNOWN.stopId, stopOf('longshan'))
  assert.ok(proposal.warnings.every(warning => warning.date === d2))
  assert.match(byCode.OUTSIDE_HOURS.message, /Bopiliao Historic Block is open 06:00–18:00 on 2026-11-21, not 19:00–19:45/)
  assert.match(byCode.PLACE_CLOSED.message, /Dihua Street is closed on 2026-11-21/)
  // Only the places the change touched were looked up, once each.
  assert.deepEqual(asked.sort(), ['ChIJ3bYX0KipQjQR6Q_UrbthM_8|' + d2, 'ChIJCd7n16ipQjQRihzEWF4z6Pg|' + d2, 'ChIJeXELiROpQjQR1REJMdOO8Xo|' + d2].sort())
  // The change is applied as version 2. Moving the bopiliao stop into its opening hours is the next change, version 3: it looks up only the
  // stop it touches and finds it open, so it has no warning (the other two stops' warnings belong to the change that made them).
  assert.equal((await api.view()).accepted?.version, 2)
  const fixed = await api.propose([{ kind: 'retime', stopId: stopOf('bopiliao'), start: at(d2, '16:00'), end: at(d2, '16:45') }], { key: 'fix' })
  assert.deepEqual(fixed.warnings, [])
  // A retry of the same key repeats the answer without asking Places again.
  const count = asked.length
  const repeat = await api.manual([{ kind: 'retime', stopId: stopOf('bopiliao'), start: at(d2, '16:00'), end: at(d2, '16:45') }],
    { base: { planVersion: 2, memoryRevision: 4 }, key: 'fix' })
  assert.ok(repeat.status === 'succeeded')
  assert.equal(asked.length, count)
})

test('a place whose lookup failed is unknown, like in a plan; stops already in the plan and places without a lookup raise no warning', async t => {
  const api = kit(t, async () => { throw new Error('Places timed out') })
  // Moving the stop within its day is a touched stop; adding a place that is resolved looks it up and fails: unknown.
  const added = await api.propose([{ kind: 'add_stop', date: d2, candidateId: 'bopiliao', start: at(d2, '14:00'), end: at(d2, '14:40') }])
  assert.deepEqual(added.warnings.map(warning => warning.code), ['HOURS_UNKNOWN'])
  // A change that touches nothing new (a departure time) looks nothing up.
  const asked: string[] = []
  const quiet = kit(t, async placeId => { asked.push(placeId); return { placeId, openingIntervals: [] } })
  const departure = await quiet.propose([{ kind: 'retime_day', date: d2, departAt: at(d2, '11:00') }])
  assert.deepEqual(departure.warnings, [])
  assert.deepEqual(asked, [])
  // Without a lookup (no Places key) manual changes get no hours check at all.
  const plain = kit(t)
  assert.deepEqual((await plain.propose([{ kind: 'add_stop', date: d2, candidateId: 'bopiliao', start: at(d2, '14:00'), end: at(d2, '14:40') }])).warnings, [])
})

test('opening hours are looked up only for days Google reports them for (the coming week), so a far-off day costs nothing and says nothing', async t => {
  const asked: string[] = []
  const api = kit(t, async (placeId, date) => { asked.push(date); return { placeId, openingIntervals: [] } })
  // Day 3 is the 22nd, three days out: looked up. After a trip move it is far away: not looked up, no warning.
  const near = await api.propose([{ kind: 'add_stop', date: d3, candidateId: 'bopiliao', start: at(d3, '17:00'), end: at(d3, '17:30') }])
  assert.deepEqual(near.warnings.map(warning => warning.code), ['PLACE_CLOSED'])
  assert.deepEqual(asked, [d3])
  const far = await api.post({ kind: 'update_trip', firstDate: '2026-12-13', lastDate: '2026-12-15' })
  assert.equal(far.statusCode, 200, far.body)
  const later = await api.propose([{ kind: 'add_stop', date: '2026-12-14', candidateId: 'bopiliao', start: at('2026-12-14', '15:00'), end: at('2026-12-14', '15:30') }],
    { key: 'far' })
  assert.deepEqual(later.warnings, [])
  assert.deepEqual(asked, [d3])
})

// ---- Task 6 and 7: versions, restore, who confirmed ----

test('version history lists every accepted version newest first and returns any of them in full', async t => {
  const api = kit(t)
  assert.deepEqual((await api.get('/versions')).json<VersionSummary[]>(), [{ version: 1, differences: [], confirmedBy: [], current: true }])
  const applied = await api.apply('p7')
  assert.equal(applied.accepted?.version, 2)
  const confirm = await api.post({ kind: 'confirm', planVersion: 2 }, 'confirm', 'mia')
  assert.equal(confirm.statusCode, 200)
  const list = (await api.get('/versions')).json<VersionSummary[]>()
  assert.deepEqual(list.map(item => [item.version, item.current]), [[2, true], [1, false]])
  assert.equal(list[0].acceptedBy, 'alex')
  assert.ok(Date.now() - Date.parse(list[0].acceptedAt!) < 60_000)
  assert.ok(list[0].differences.length > 0)
  assert.match(list[0].differences.join('\n'), /Chiang Kai-shek Memorial Hall/)
  // Who has confirmed: ids on the version, names from the trip's members.
  assert.deepEqual(list[0].confirmedBy, ['mia'])
  const after = await api.view()
  const names = new Map(after.members.map(member => [member.id, member.name]))
  assert.deepEqual(after.accepted!.confirmedBy.map(id => names.get(id)), ['Mia'])
  assert.deepEqual(after.members.filter(member => !after.accepted!.confirmedBy.includes(member.id)).map(member => member.name), ['Alex', 'Ben', 'Yuki'])
  const one = (await api.get('/versions/1')).json<{ version: number; itinerary: { days: { stops: { id: string }[] }[] } }>()
  assert.equal(one.version, 1)
  assert.ok(one.itinerary.days[2].stops.some(stop => stop.id === 'sMemorial'))
  assert.deepEqual((await api.get('/versions/2')).json(), after.accepted)
  assert.equal((await api.get('/versions/9')).statusCode, 404)
  assert.equal((await api.get('/versions/0')).statusCode, 422)
  assert.equal((await api.get('/versions/abc')).statusCode, 422)
  // Members only.
  assert.equal((await api.get('/versions', 'outsider')).statusCode, 403)
  assert.equal((await api.app.inject({ url: root + '/versions' })).statusCode, 401)
})

test('restore_version brings an earlier version back at once, as a new version', async t => {
  const api = kit(t)
  await api.apply('p7')
  const v2 = await api.view()
  assert.equal(v2.accepted?.itinerary.days[2].stops.some(stop => stop.id === 'sMemorial'), false)
  const proposal = await api.propose([{ kind: 'restore_version', version: 1 }], { base: { planVersion: 2, memoryRevision: 4 } })
  // Nobody presses Apply: the restore is the next accepted version.
  assert.equal(proposal.status, 'accepted')
  assert.deepEqual(proposal.base, { planVersion: 2, memoryRevision: 4 })
  assert.equal(proposal.differences[0], 'Restore version 1')
  assert.match(proposal.differences.join('\n'), /Add Chiang Kai-shek Memorial Hall/)
  assert.match(proposal.differences.join('\n'), /Day 3 departure 11:00 → 08:30/)
  const original = (await api.get('/versions/1')).json<{ itinerary: unknown }>().itinerary
  assert.deepEqual(proposal.preview, original)
  const applied = await api.view()
  assert.equal(applied.accepted?.version, 3)
  assert.deepEqual(applied.pending, [])
  assert.deepEqual(applied.accepted?.itinerary, original)
  const list = (await api.get('/versions')).json<VersionSummary[]>()
  assert.deepEqual(list.map(item => item.version), [3, 2, 1])
  assert.equal(list[0].differences[0], 'Restore version 1')
  // The history itself is untouched: version 1 is still version 1.
  assert.deepEqual((await api.get('/versions/1')).json<{ itinerary: unknown }>().itinerary, original)
})

test('restore_version is refused for the current version, a missing one, and when combined with other changes', async t => {
  const api = kit(t)
  assert.deepEqual(codes(await api.refused([{ kind: 'restore_version', version: 1 }])), ['NO_CHANGE'])
  const missing = await api.post({ kind: 'plan', base: { planVersion: 1, memoryRevision: 4 }, request: { kind: 'manual', changes: [{ kind: 'restore_version', version: 7 }] } })
  assert.equal(missing.statusCode, 404)
  assert.equal(missing.json().error.code, 'NOT_FOUND')
  const mixed = await api.post({ kind: 'plan', base: { planVersion: 1, memoryRevision: 4 }, request: { kind: 'manual', changes: [
    { kind: 'restore_version', version: 1 }, { kind: 'retime_day', date: d1, departAt: at(d1, '09:00') }] } })
  assert.equal(mixed.statusCode, 422)
  assert.equal(mixed.json().error.code, 'INVALID_INPUT')
  assert.equal((await api.post({ kind: 'plan', base: { planVersion: 1, memoryRevision: 4 }, request: { kind: 'manual', changes: [{ kind: 'restore_version', version: 0 }] } })).statusCode, 422)
})

test('restoring across a date change: a version whose days left the trip is a 409, and one that still fits restores with empty new days', async t => {
  const api = kit(t)
  await api.apply('p7')
  const update = (patch: object, key: string) => api.post({ kind: 'update_trip', ...patch }, key)
  // The trip gets longer: version 1 still fits, and the new days start empty.
  assert.equal((await update({ lastDate: '2026-11-24' }, 'longer')).statusCode, 200)
  const proposal = await api.propose([{ kind: 'restore_version', version: 1 }], { base: { planVersion: 2, memoryRevision: 4 } })
  assert.deepEqual(proposal.preview.days.map(day => day.date), [d1, d2, d3, '2026-11-23', '2026-11-24'])
  assert.deepEqual(proposal.preview.days[4].stops, [])
  // The restore is applied at once, as version 3.
  assert.equal((await api.view()).accepted?.version, 3)
  // The trip moves to other dates (a new version). Version 1 was planned for the old dates: it cannot be restored onto these.
  const moved = await update({ firstDate: '2026-12-01', lastDate: '2026-12-05' }, 'move')
  assert.equal(moved.statusCode, 200, moved.body)
  const view = await api.view()
  assert.equal(view.accepted?.version, 4)
  const response = await api.post({ kind: 'plan', base: { planVersion: 4, memoryRevision: 4 }, request: { kind: 'manual', changes: [{ kind: 'restore_version', version: 1 }] } })
  assert.equal(response.statusCode, 409)
  assert.equal(response.json().error.code, 'TRIP_DATES_CHANGED')
  assert.match(response.json().error.message, /2026-11-20/)
  // The versions made on those dates are listed, and the move itself says what it did.
  const list = (await api.get('/versions')).json<VersionSummary[]>()
  assert.deepEqual(list.map(item => item.version), [4, 3, 2, 1])
  assert.match(list[0].differences[0], /moved by \+11 days/)
  assert.equal(list[0].acceptedBy, 'alex')
})

test('a place that has left the list blocks a restore that needs it', async t => {
  const api = kit(t)
  await api.apply('p7')
  const excluded = await api.post({ kind: 'edit_memory', memoryRevision: 4, edit: { kind: 'exclude', candidateId: 'memorial' } })
  assert.equal(excluded.statusCode, 200, excluded.body)
  const issues = await api.refused([{ kind: 'restore_version', version: 1 }], { base: { planVersion: 2, memoryRevision: 5 } })
  assert.deepEqual(codes(issues), ['UNRESOLVED_PLACE'])
  assert.equal(issues[0].stopId, 'sMemorial')
  assert.equal(issues[0].date, d3)
  assert.match(issues[0].message, /Chiang Kai-shek Memorial Hall/)
})
