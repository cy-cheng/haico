import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyPrompt, discardPrompt, keepOriginalPrompt } from './decisions'

const plan = (confirmedBy: string[]) => ({ version: 3, itinerary: { days: [] }, confirmedBy })
const proposal = { id: 'p1', base: { planVersion: 3, memoryRevision: 1 } }

test('applying asks only when confirmations would be cleared', () => {
  assert.equal(applyPrompt({ accepted: null, pending: [] }, proposal), null)
  assert.equal(applyPrompt({ accepted: plan([]), pending: [] }, proposal), null)
  const prompt = applyPrompt({ accepted: plan(['a', 'b']), pending: [] }, proposal)
  assert.deepEqual(prompt, {
    title: 'Apply this change?', confirmLabel: 'Apply',
    message: 'Applying makes version 4. 2 confirmations will be cleared, so everyone has to confirm again.',
  })
  assert.match(applyPrompt({ accepted: plan(['a']), pending: [] }, proposal)!.message, /1 confirmation will be cleared/)
})

test('other pending proposals are named, this one is not counted', () => {
  const pending = [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }] as never
  assert.match(applyPrompt({ accepted: plan(['a']), pending }, proposal)!.message, /2 other pending proposals will go out of date\.$/)
  const single = [{ id: 'p1' }, { id: 'p2' }] as never
  assert.match(applyPrompt({ accepted: plan(['a']), pending: single }, proposal)!.message, /1 other pending proposal will go out of date\./)
})

test('keeping the original says it is final', () => {
  const prompt = keepOriginalPrompt({ accepted: plan([]) }, proposal)
  assert.equal(prompt.confirmLabel, 'Keep original')
  assert.match(prompt.message, /cannot be reopened/)
  assert.match(prompt.message, /version 3/)
  assert.match(keepOriginalPrompt({ accepted: null }, { base: { planVersion: 0, memoryRevision: 0 } }).message, /version 0/)
})

test('discarding counts the edits', () => {
  assert.equal(discardPrompt(1).message, '1 change to this day will be lost.')
  assert.equal(discardPrompt(3).message, '3 changes to this day will be lost.')
})
