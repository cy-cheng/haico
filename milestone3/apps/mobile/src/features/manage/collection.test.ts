import assert from 'node:assert/strict'
import { test } from 'node:test'
import { collectionSummary, readsNotice, scopeChoices, scopeText } from './collection'

test('each collection state says what is happening', () => {
  assert.deepEqual(collectionSummary({ collection: 'inactive', scope: null }), {
    status: 'Not collecting', line: 'Waymark is not reading this channel yet. Places shared in Discord will not appear until you start.',
  })
  assert.deepEqual(collectionSummary({ collection: 'active', scope: { mode: 'from_now' } }), { status: 'Collecting', line: 'Reading this channel: new messages only.' })
  assert.equal(collectionSummary({ collection: 'active', scope: { mode: 'history' } }).line, 'Reading this channel: earlier messages included.')
  assert.match(collectionSummary({ collection: 'paused', scope: { mode: 'from_message', messageId: 'm' } }).line, /^Paused\..*from a chosen message on/)
  assert.equal(collectionSummary({ collection: 'paused', scope: null }).status, 'Paused')
})

test('the scope choices match what Discord offers and what the contract accepts', () => {
  assert.deepEqual(scopeChoices.map((choice) => choice.scope.mode), ['from_now', 'history'])
  assert.equal(scopeText({ mode: 'history' }), 'earlier messages included')
  assert.match(readsNotice, /messages and links/)
  assert.match(readsNotice, /AI provider/)
})
