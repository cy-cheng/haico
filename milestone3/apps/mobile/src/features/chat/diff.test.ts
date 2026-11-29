import assert from 'node:assert/strict'
import test from 'node:test'
import type { Itinerary, Proposal, TripView } from '@waymark/contracts'
import data from '../../../../../fixtures/trip-view.json'
import { clarifyItems, diffDays, draftLines, firstChangedDate, monthDay, shortLabel, wantsFullDraft } from './diff'

const view = data as TripView
const accepted = view.accepted!.itinerary
const copy = (value: Itinerary): Itinerary => JSON.parse(JSON.stringify(value))

test('Day diff lists added, retimed and removed stops in time order', () => {
  const preview = copy(accepted)
  const day2 = preview.days[1]
  day2.stops.push({ id: 'y', candidateId: 'bopiliao', start: '2026-11-21T14:00:00+08:00', end: '2026-11-21T14:45:00+08:00', sourceIds: [] })
  const day3 = preview.days[2]
  day3.departAt = '2026-11-22T11:00:00+08:00'
  day3.stops = day3.stops.filter((stop) => stop.candidateId !== 'memorial')
  day3.stops[0].start = '2026-11-22T12:30:00+08:00'
  const diff = diffDays(preview, accepted)
  assert.deepEqual(diff.map((day) => day.date), ['2026-11-21', '2026-11-22'])
  assert.deepEqual(diff[0].rows.map((row) => [row.kind, row.time]), [['add', '14:00–14:45']])
  assert.deepEqual(diff[1].rows.map((row) => [row.kind, row.candidateId]), [['remove', 'memorial'], ['move', 'lunch']])
  assert.deepEqual(diff[1].departure, { from: '08:30', to: '11:00' })
  assert.equal(diff[1].rows[1].oldTime, '12:15–12:45')
  assert.equal(firstChangedDate(preview, accepted), '2026-11-21')
  assert.deepEqual(diffDays(accepted, accepted), [])
})

test('Draft lines summarise each day with the split marker and stop counts', () => {
  const lines = draftLines(accepted, view.memory.candidates)
  assert.deepEqual(lines.map((line) => line.stops), [1, 1, 5])
  assert.deepEqual(lines[2].names, ['Chiang Kai-shek Memorial Hall', 'split', 'Taipei Main Station'])
  assert.equal(lines[1].city, 'New Taipei City')
  assert.equal(monthDay('2026-11-20'), '11/20')
})

test('Full-trip requests become drafts and pick bubbles use the short label', () => {
  assert.ok(wantsFullDraft('Plan our 3 days'))
  assert.ok(wantsFullDraft('draft the whole trip'))
  assert.ok(!wantsFullDraft('Day 2 afternoon is still open — plan it for us'))
  assert.equal(shortLabel('Dadaocheng · Old-town stroll'), 'Dadaocheng')
  const proposal = { warnings: [{ code: 'HOURS', message: 'Check opening hours' }] } as Proposal
  assert.deepEqual(clarifyItems(proposal, [{ ...view.memory.candidates[0], state: 'unresolved', label: 'Riverside café' }]), ['Riverside café', 'Check opening hours'])
})
