import assert from 'node:assert/strict'
import { test } from 'node:test'
import { categoryOf, memberColor, reactionCounts } from './tokens'

test('categories come from candidate tags', () => {
  assert.equal(categoryOf(['Food']).key, 'food')
  assert.equal(categoryOf(['Sights']).label, 'Sights')
  assert.equal(categoryOf(['shopping']).key, 'shop')
  const transit = categoryOf(['Transit'])
  assert.equal(transit.key, 'other')
  assert.equal(transit.label, 'Transit')
  assert.equal(categoryOf(undefined).key, 'other')
})

test('member colours follow trip member order and reactions are counted', () => {
  const members = [{ id: 'mia', name: 'Mia' }, { id: 'alex', name: 'Alex' }]
  assert.equal(memberColor(members, 'mia'), '#b93a22')
  assert.equal(memberColor(members, 'alex'), '#2a4bb0')
  assert.match(memberColor(members, 'stranger'), /^#[0-9a-f]{6}$/)
  assert.deepEqual(reactionCounts([{ value: 'heart' }, { value: 'heart' }, { value: 'cross' }]), { heart: 2, check: 0, minus: 0, cross: 1 })
})
