import assert from 'node:assert/strict'
import test from 'node:test'
import type { PlanRequest } from '@waymark/contracts'
import { openDatabase, readTrip, seedDemo } from '../db/index.js'
import { change, output } from './fixtures.js'
import { createPlanValidator } from './validate.js'
import { dayFromText, inferContext } from './day-scope.js'

// The seeded Taipei trip: Day 1 (2026-11-20) has the station, Day 2 (2026-11-21) Tamsui 12:00–13:15, Day 3 is a split day.
function validatorFor(date: string) {
  const db = openDatabase(':memory:')
  seedDemo(db)
  const view = readTrip(db, 'taipei')!
  db.close()
  const request: PlanRequest = { kind: 'revise', instruction: 'Move it please', context: { date } }
  const base = view.accepted!.itinerary
  return { base, validate: createPlanValidator({ view, base, request, facts: new Map(), sourceIds: new Set(view.memory.sources.map(source => source.id)), allowClarify: true }) }
}
const at = (date: string, clock: string) => `${date}T${clock}:00+08:00`
const errors = (verdict: ReturnType<ReturnType<typeof createPlanValidator>>) => verdict.ok ? [] : verdict.errors

test('a request about one day may move a place in from another day, and the other day keeps the rest', () => {
  const { base, validate } = validatorFor('2026-11-20')
  const tamsui = base.days[1].stops[0]
  const verdict = validate(output({ kind: 'patch', sourceIds: [], changes: [
    change({ kind: 'remove_stop', stopId: tamsui.id }),
    change({ kind: 'add_stop', date: '2026-11-20', candidateId: tamsui.candidateId, start: at('2026-11-20', '15:00'), end: at('2026-11-20', '16:00') }),
  ] }))
  assert.ok(verdict.ok, JSON.stringify(errors(verdict)))
})

test('a request about one day may move a place out to another day', () => {
  const { base, validate } = validatorFor('2026-11-21')
  const tamsui = base.days[1].stops[0]
  const verdict = validate(output({ kind: 'patch', sourceIds: [], changes: [
    change({ kind: 'remove_stop', stopId: tamsui.id }),
    change({ kind: 'add_stop', date: '2026-11-20', candidateId: tamsui.candidateId, start: at('2026-11-20', '15:00'), end: at('2026-11-20', '16:00') }),
  ] }))
  assert.ok(verdict.ok, JSON.stringify(errors(verdict)))
})

test('any other change to a day outside the request is still refused', () => {
  const { base, validate } = validatorFor('2026-11-20')
  const tamsui = base.days[1].stops[0]
  // Removed from Day 2 but not brought to Day 1: not a move.
  const dropped = validate(output({ kind: 'patch', sourceIds: [], changes: [change({ kind: 'remove_stop', stopId: tamsui.id })] }))
  assert.ok(errors(dropped).some(message => /2026-11-21 must stay as it is/.test(message)), JSON.stringify(errors(dropped)))
  // A new place on Day 2 that did not come from Day 1.
  const added = validatorFor('2026-11-20').validate(output({ kind: 'patch', sourceIds: [], changes: [
    change({ kind: 'add_stop', date: '2026-11-21', candidateId: 'dihua', start: at('2026-11-21', '15:00'), end: at('2026-11-21', '16:00') }),
  ] }))
  assert.ok(errors(added).some(message => /2026-11-21 must stay as it is/.test(message)), JSON.stringify(errors(added)))
  // A move in that also retimes what stays on the other day.
  const { base: again, validate: third } = validatorFor('2026-11-21')
  const station = again.days[0].stops[0]
  const retimed = third(output({ kind: 'patch', sourceIds: [], changes: [
    change({ kind: 'remove_stop', stopId: again.days[1].stops[0].id }),
    change({ kind: 'add_stop', date: '2026-11-20', candidateId: again.days[1].stops[0].candidateId, start: at('2026-11-20', '15:00'), end: at('2026-11-20', '16:00') }),
    change({ kind: 'retime', stopId: station.id, start: at('2026-11-20', '10:30'), end: at('2026-11-20', '10:45') }),
  ] }))
  assert.ok(errors(retimed).some(message => /2026-11-20 must stay as it is/.test(message)), JSON.stringify(errors(retimed)))
})

test('the day a request names in words becomes its scope; several days or the whole trip leave it open', () => {
  const dates = ['2026-11-20', '2026-11-21', '2026-11-22']
  assert.equal(dayFromText('請幫我們排第一天', dates), '2026-11-20')
  assert.equal(dayFromText('Plan Day 2 please', dates), '2026-11-21')
  assert.equal(dayFromText('最後一天想去夜市', dates), '2026-11-22')
  assert.equal(dayFromText('last day relaxed', dates), '2026-11-22')
  assert.equal(dayFromText('排第一天跟第二天', dates), undefined)
  assert.equal(dayFromText('幫我排三天的行程', dates), undefined)
  assert.equal(dayFromText('plan the whole trip', dates), undefined)
  assert.equal(dayFromText('Generate a plan from the discussion summary', dates), undefined)
  assert.deepEqual(inferContext(['Plan Day 1', 'Member\'s words: 排第一天'], dates), { date: '2026-11-20' })
  assert.equal(inferContext(['Plan Day 1', 'also day 3'], dates), undefined)
  assert.equal(inferContext(['Plan Day 1'], ['2026-11-20']), undefined)
})

test('a first plan for one day must leave the other days empty', () => {
  const db = openDatabase(':memory:')
  seedDemo(db)
  const view = readTrip(db, 'taipei')!
  db.close()
  const request: PlanRequest = { kind: 'draft', instruction: '排第一天', context: { date: '2026-11-20' } }
  const validate = createPlanValidator({ view, base: null, request, facts: new Map(), sourceIds: new Set(view.memory.sources.map(source => source.id)), allowClarify: true })
  const station = view.accepted!.itinerary.days[0].stops[0]
  const tamsui = view.accepted!.itinerary.days[1].stops[0]
  const day = (date: string, stops: { candidateId: string; start: string; end: string }[]) =>
    ({ date, departAt: at(date, '09:00'), split: null, stops: stops.map(stop => ({ ...stop, sourceIds: [] })) })
  const first = { candidateId: station.candidateId, start: at('2026-11-20', '10:00'), end: at('2026-11-20', '10:30') }
  const spilled = validate(output({ kind: 'drafted', sourceIds: [], days: [
    day('2026-11-20', [first]),
    day('2026-11-21', [{ candidateId: tamsui.candidateId, start: at('2026-11-21', '12:00'), end: at('2026-11-21', '13:00') }]),
    day('2026-11-22', []),
  ] }))
  assert.ok(errors(spilled).some(message => /Leave 2026-11-21 with no stops/.test(message)), JSON.stringify(errors(spilled)))
  const kept = validate(output({ kind: 'drafted', sourceIds: [], days: [day('2026-11-20', [first]), day('2026-11-21', []), day('2026-11-22', [])] }))
  assert.ok(!errors(kept).some(message => /Leave/.test(message)), JSON.stringify(errors(kept)))
})
