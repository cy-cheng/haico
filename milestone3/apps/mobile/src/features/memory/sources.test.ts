import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TripView } from '@waymark/contracts'
import { noteSourcesLabel, readableSourceText } from './sources'

const view = {
  members: [{ id: 'ben', name: 'Ben' }, { id: 'mia', name: 'Mia' }],
  formerMembers: [{ id: 'yuki', name: 'Yuki' }],
  memory: { sources: [
    { id: 'm1', authorId: 'ben', text: '', url: null, at: '' }, { id: 'm2', authorId: 'mia', text: '', url: null, at: '' },
    { id: 'm3', authorId: 'ben', text: '', url: null, at: '' }, { id: 'm4', authorId: 'yuki', text: '', url: null, at: '', deleted: true },
  ] },
} as unknown as TripView

test('a summary note names the authors of its source messages', () => {
  assert.equal(noteSourcesLabel(view, ['m1']), 'Source: Ben')
  assert.equal(noteSourcesLabel(view, ['m1', 'm2', 'm3']), 'Sources: Ben, Mia')
})

test('a note whose messages are gone falls back to the count', () => {
  assert.equal(noteSourcesLabel(view, ['m4', 'm9']), '2 sources')
  assert.equal(noteSourcesLabel(view, []), '0 sources')
})

test('an app request stored as command JSON by an older server is shown as a sentence', () => {
  assert.equal(readableSourceText('{"kind":"draft","instruction":"Plan our 3 days"}'), 'Plan our 3 days')
  assert.equal(readableSourceText('{"kind":"draft"}'), 'Plan the trip')
  assert.equal(readableSourceText('{"kind":"revise","instruction":"  "}'), 'Revise the plan')
  assert.equal(readableSourceText('{"kind":"manual","changes":[{"kind":"remove_stop","stopId":"s1"},{"kind":"remove_stop","stopId":"s2"},{"kind":"add_stop","date":"2026-11-21"}]}'),
    'Manual edit: remove a stop, add a stop')
  assert.equal(readableSourceText('{"kind":"manual","changes":[{"kind":"restore_version","version":1}]}'), 'Manual edit: restore version 1')
  assert.equal(readableSourceText('{"optionId":"o1"}'), 'Picked an option')
})

test('other source text is left as it is', () => {
  for (const text of ['Let us go to Jiufen', '{not json', '{"hello":"world"}', 'Manual edit: Day 2 · Remove Longshan Temple', '']) assert.equal(readableSourceText(text), text)
})
