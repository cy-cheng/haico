import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Candidate, TripView } from '@waymark/contracts'
import { summarizeInstruction } from './extract.js'
import { placeReactions } from './summarize.js'

const candidate = (label: string, votes: Candidate['votes'], state: Candidate['state'] = 'resolved'): Candidate =>
  ({ id: label, label, state, place: null, choices: [], sourceIds: [], votes })

test('the summary model is shown every collected place with who reacted how, and is told to use the reactions', () => {
  const view = {
    members: [{ id: 'mia', name: 'Mia' }, { id: 'alex', name: 'Alex' }, { id: 'chloe', name: 'Chloe' }],
    memory: {
      candidates: [
        candidate('Huashan 1914', [{ memberId: 'chloe', value: 'check' }, { memberId: 'alex', value: 'minus' }]),
        candidate('Shilin Night Market', [{ memberId: 'mia', value: 'cross' }, { memberId: 'chloe', value: 'heart' }]),
        candidate('Elephant Mountain', []),
        candidate('Taipei 101', [{ memberId: 'mia', value: 'cross' }], 'excluded'),
      ],
    },
  } as unknown as TripView
  assert.deepEqual(placeReactions(view), [
    '- Huashan 1914 (want to: Chloe; no opinion: Alex)',
    '- Shilin Night Market (must go: Chloe; skip: Mia)',
    '- Elephant Mountain (no reactions yet)',
  ])
  assert.match(summarizeInstruction, /never say nobody has responded to a place that has reactions/)
})

test('the summary model is told to write the notes in the language the chat uses and to keep the JSON keys', () => {
  assert.match(summarizeInstruction, /in the language most of the messages use \(Traditional Chinese chat gets Traditional Chinese notes\)/)
  assert.match(summarizeInstruction, /Keep the JSON keys and the "decided" \/ "undecided" values exactly as the schema names them/)
})
