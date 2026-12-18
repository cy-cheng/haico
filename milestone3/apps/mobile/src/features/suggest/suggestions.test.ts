import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Candidate } from '@waymark/contracts'
import { isAiSuggestion, reasonOf, splitShortlist, suggestCommand, suggestionsSummary, suggestScope } from './suggestions'

const suggested = { by: 'm', at: '2026-11-01T00:00:00Z', reason: 'Fills the open afternoon.', links: [] }
const place = (id: string, extra: Partial<Candidate> = {}): Candidate => ({ id, label: id, state: 'resolved', choices: [], sourceIds: [], votes: [], ...extra }) as Candidate

test('a suggested place stays in the AI group until a member votes Must go or Want on it', () => {
  assert.equal(isAiSuggestion(place('a', { suggested })), true)
  assert.equal(isAiSuggestion(place('a', { suggested, votes: [{ memberId: 'x', value: 'minus' }, { memberId: 'y', value: 'cross' }] })), true, 'No opinion and Skip do not adopt it')
  assert.equal(isAiSuggestion(place('a', { suggested, votes: [{ memberId: 'x', value: 'check' }] })), false)
  assert.equal(isAiSuggestion(place('a', { suggested, votes: [{ memberId: 'x', value: 'heart' }] })), false)
  assert.equal(isAiSuggestion(place('a')), false, 'a shared place is never an AI suggestion')
  assert.equal(isAiSuggestion(place('a', { suggested, state: 'excluded' })), false)
})

test('the shortlist splits into the group\'s places and the AI\'s, in order, without skipped places', () => {
  const list = [
    place('shared-1'), place('ai-1', { suggested }), place('adopted', { suggested, votes: [{ memberId: 'x', value: 'check' }] }),
    place('skipped', { suggested, state: 'excluded' }), place('shared-2', { state: 'unresolved' }), place('ai-2', { suggested }),
  ]
  const { saved, ai } = splitShortlist(list)
  assert.deepEqual(saved.map((entry) => entry.id), ['shared-1', 'adopted', 'shared-2'])
  assert.deepEqual(ai.map((entry) => entry.id), ['ai-1', 'ai-2'])
  assert.deepEqual(splitShortlist([]), { saved: [], ai: [] })
})

test('the suggest command leaves out empty words and a day that is not in the trip', () => {
  const dates = ['2026-11-20', '2026-11-21']
  assert.deepEqual(suggestCommand('  ', null), { kind: 'suggest' })
  assert.deepEqual(suggestCommand(' a quiet café ', '2026-11-21', dates), { kind: 'suggest', text: 'a quiet café', date: '2026-11-21' })
  assert.deepEqual(suggestCommand('', '2027-01-01', dates), { kind: 'suggest' })
  assert.deepEqual(suggestCommand('x', '2026-11-20'), { kind: 'suggest', text: 'x', date: '2026-11-20' })
  assert.equal(suggestCommand('y'.repeat(900)).text!.length, 500)
})

test('the input says which day it covers', () => {
  const dates = ['2026-11-20', '2026-11-21']
  assert.equal(suggestScope(dates, '2026-11-21'), 'Day 2')
  assert.equal(suggestScope(dates, null), 'the whole trip')
  assert.equal(suggestScope(dates, '2027-01-01'), 'the whole trip')
  assert.equal(suggestScope(['2026-11-20'], '2026-11-20'), 'your day')
})

test('the chat line names the places that were added, skips unknown ones, and shows only the note when there are none', () => {
  const view = { memory: { candidates: [place('a', { label: 'Dihua Street' }), place('b', { label: 'b', place: { id: 'g', name: 'Tamsui Old Street', coordinates: null } })] } }
  assert.deepEqual(suggestionsSummary({ id: '1', at: 't', kind: 'suggestions', jobId: 'j', candidateIds: ['a', 'b', 'gone'], note: ' Looked near the river. ' }, view as never),
    { title: 'Waymark suggested 3 places', names: ['Dihua Street', 'Tamsui Old Street'], note: 'Looked near the river.' })
  assert.deepEqual(suggestionsSummary({ id: '1', at: 't', kind: 'suggestions', jobId: 'j', candidateIds: ['a'], note: '' }, view as never),
    { title: 'Waymark suggested 1 place', names: ['Dihua Street'], note: '' })
  assert.deepEqual(suggestionsSummary({ id: '2', at: 't', kind: 'suggestions', jobId: 'j', candidateIds: [], note: 'Nothing new fits.' }, view as never),
    { title: 'No new places', names: [], note: 'Nothing new fits.' })
})

test('the reason is the AI\'s own line, trimmed', () => {
  assert.equal(reasonOf(place('a', { suggested: { ...suggested, reason: ' Because. ' } })), 'Because.')
  assert.equal(reasonOf(place('a')), null)
})
