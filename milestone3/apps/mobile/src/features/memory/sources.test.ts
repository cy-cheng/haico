import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TripView } from '@waymark/contracts'
import { noteSourcesLabel } from './sources'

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
