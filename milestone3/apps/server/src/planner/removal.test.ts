import assert from 'node:assert/strict'
import test from 'node:test'
import type { PlanRequest } from '@waymark/contracts'
import { openDatabase, readTrip, seedDemo } from '../db/index.js'
import { change, output } from './fixtures.js'
import { createPlanValidator } from './validate.js'

// The user study: "remove the shrine and move dinner later" came back with dinner moved and the shrine still there, and nobody noticed.

test('a place the request asks to remove that is still in the plan is sent back once, then the members are warned', () => {
  const db = openDatabase(':memory:')
  seedDemo(db)
  const view = readTrip(db, 'taipei')!
  db.close()
  const base = view.accepted!.itinerary
  const day = base.days.find(item => item.stops.length >= 2)!
  const [kept, other] = day.stops
  const name = view.memory.candidates.find(candidate => candidate.id === kept.candidateId)!.label
  const request: PlanRequest = { kind: 'revise', instruction: `拿掉${name}，然後${other.id}晚一點` }
  const validate = createPlanValidator({ view, base, request, facts: new Map(), sourceIds: new Set(view.memory.sources.map(source => source.id)), allowClarify: true })
  const later = (iso: string) => new Date(Date.parse(iso) + 15 * 60_000).toISOString().replace('.000Z', 'Z')
  const half = output({ kind: 'patch', sourceIds: [], changes: [change({ kind: 'retime', stopId: other.id, start: later(other.start), end: later(other.end) })] })
  const first = validate(half)
  assert.ok(!first.ok && first.errors.some(message => message.includes(`asks to remove ${name}`)), JSON.stringify(first))
  const second = validate(half)
  assert.ok(second.ok && second.value.kind === 'proposal' && second.value.warnings.some(warning => warning.code === 'REMOVAL_MISSING'), JSON.stringify(second))
  // Removing it is accepted without a word.
  const done = createPlanValidator({ view, base, request, facts: new Map(), sourceIds: new Set(view.memory.sources.map(source => source.id)), allowClarify: true })(
    output({ kind: 'patch', sourceIds: [], changes: [change({ kind: 'remove_stop', stopId: kept.id })] }))
  assert.ok(done.ok || !done.errors.some(message => message.includes('asks to remove')), JSON.stringify(done))
})
