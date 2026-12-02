import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Candidate, TripView } from '@waymark/contracts'
import data from '../../../../../fixtures/trip-view.json'
import { correctionLines } from './corrections'

const view = data as TripView
const ben = view.members[0]

const candidate = (corrections?: Candidate['corrections']): Pick<Candidate, 'corrections'> => ({ corrections })

test('a place that was never switched shows no correction', () => {
  assert.deepEqual(correctionLines(view, candidate()), [])
  assert.deepEqual(correctionLines(view, candidate([])), [])
})

test('a switch reads "Ben changed this from A to B", newest first, with its time', () => {
  const lines = correctionLines(view, candidate([
    { by: ben.id, at: '2026-11-18T05:00:00Z', from: { id: 'a', name: 'Taipei Station Branch' }, to: { id: 'b', name: 'Lungshan Temple Branch' } },
    { by: ben.id, at: '2026-11-18T06:00:00Z', from: { id: 'b', name: 'Lungshan Temple Branch' }, to: { id: 'a', name: 'Taipei Station Branch' } },
  ]))
  assert.deepEqual(lines, [
    { text: `${ben.name} changed this from Lungshan Temple Branch to Taipei Station Branch`, at: '2026-11-18T06:00:00Z' },
    { text: `${ben.name} changed this from Taipei Station Branch to Lungshan Temple Branch`, at: '2026-11-18T05:00:00Z' },
  ])
})

test('a member who left the trip is still named', () => {
  const lines = correctionLines({ ...view, members: [], formerMembers: [{ id: 'gone', name: 'Gone' }] } as never,
    candidate([{ by: 'gone', at: '2026-11-18T05:00:00Z', from: { id: 'a', name: 'A' }, to: { id: 'b', name: 'B' } }]))
  assert.match(lines[0].text, /changed this from A to B$/)
  assert.ok(!lines[0].text.startsWith('undefined'))
})
