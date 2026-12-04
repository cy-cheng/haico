import assert from 'node:assert/strict'
import test from 'node:test'
import type { Candidate, Place } from '@waymark/contracts'
import { interpretValidator, nearWords } from './assist.js'
import { extractValidator } from './extract.js'
import { searchSpec } from './import.js'

const candidate = (id: string, state: Candidate['state'] = 'resolved'): Candidate =>
  ({ id, label: id, state, place: null, choices: [], sourceIds: [], votes: [] })

test('extraction keeps "near" and a note, drops a near that only repeats the label, and lists one place once', () => {
  const validate = extractValidator(['m1'])
  const result = validate({ mentions: [
    { label: '永康街牛肉麵', city: null, near: '永康街牛肉麵', note: 'Famous braised beef noodles', sourceIds: ['m1'] },
    { label: '永康街 牛肉麵', city: null, near: null, note: null, sourceIds: ['m1'] },
    { label: 'Starbucks', city: 'Taipei', near: 'Taipei 101', note: null, sourceIds: ['m1'] },
  ] })
  assert.ok(result.ok)
  assert.deepEqual(result.value, [
    { label: '永康街牛肉麵', city: null, near: null, note: 'Famous braised beef noodles', sourceIds: ['m1'] },
    { label: 'Starbucks', city: 'Taipei', near: 'Taipei 101', note: null, sourceIds: ['m1'] },
  ])
  // Answers recorded before near and note existed still read.
  assert.deepEqual(validate({ mentions: [{ label: 'Tamsui', city: null, sourceIds: ['m1'] }] }),
    { ok: true, value: [{ label: 'Tamsui', city: null, near: null, note: null, sourceIds: ['m1'] }] })
})

test('a request is read into one action, and only saved places can be changed or removed', () => {
  const validate = interpretValidator([candidate('c1'), candidate('gone', 'excluded')], { text: 'x', repliedText: null, hasLinks: false })
  const none = { places: [], targetId: null, instruction: null, answer: null }
  assert.deepEqual(validate({ ...none, action: 'summarize' }), { ok: true, value: { action: 'summarize' } })
  assert.equal(validate({ ...none, action: 'remove_place', targetId: 'gone' }).ok, false)
  assert.equal(validate({ ...none, action: 'remove_place', targetId: 'made-up' }).ok, false)
  assert.deepEqual(validate({ ...none, action: 'remove_place', targetId: 'c1' }), { ok: true, value: { action: 'remove_place', targetId: 'c1' } })
  assert.equal(validate({ ...none, action: 'save_places' }).ok, false, 'saving needs a place unless there is a link')
  assert.equal(interpretValidator([], { text: 'x', repliedText: null, hasLinks: true })({ ...none, action: 'save_places' }).ok, true)
  assert.equal(validate({ ...none, action: 'question' }).ok, false, 'a question needs an answer')
  assert.deepEqual(validate({ ...none, action: 'change_place', targetId: 'c1', places: [{ label: 'Starbucks', city: null, near: 'Taipei 101', note: null }] }),
    { ok: true, value: { action: 'change_place', targetId: 'c1', places: [{ label: 'Starbucks', city: null, near: 'Taipei 101', note: null }] } })
  assert.equal(validate({ ...none, action: 'dance' }).ok, false)
})

test('a search that names a landmark looks the landmark up and lists what is around it, closest first', async () => {
  const at = (lat: number, lng: number) => ({ lat, lng })
  const place = (id: string, coordinates: { lat: number; lng: number }): Place => ({ id, name: id, coordinates })
  const calls: string[] = []
  const places = {
    searchPlaces: async (_trip: string, query: string) => { calls.push('search ' + query); return [place('taipei-101', at(25.0339, 121.5645))] },
    searchNear: async (_trip: string, query: string, near: { lat: number; lng: number }, radius?: number) => {
      calls.push(`near ${query} ${near.lat},${near.lng} ${radius}`)
      return query === 'Starbucks' ? [place('far', at(25.05, 121.55)), place('close', at(25.0340, 121.5646))] : [place('taipei-101', at(25.0339, 121.5645))]
    },
    facts: async () => { throw new Error('unused') },
  }
  const found = await searchSpec(places, 't', { label: 'Starbucks', city: null, near: 'Taipei 101', note: null }, { center: null, city: 'Taipei' })
  assert.deepEqual(found.options.map(item => item.id), ['close', 'far'])
  // The trip's city is added only when the landmark does not already name it ("Taipei 101" does).
  assert.deepEqual(calls, ['search Taipei 101', 'near Starbucks 25.0339,121.5645 1500'])
  // Without a landmark the search is only biased to the trip's area.
  calls.length = 0
  await searchSpec(places, 't', { label: '鼎泰豐', city: null, near: null, note: null }, { center: at(25.04, 121.53), city: null })
  assert.deepEqual(calls, ['near 鼎泰豐 25.04,121.53 30000'])
  assert.ok(nearWords.test('台北101附近的星巴克') && nearWords.test('Starbucks near Taipei 101') && !nearWords.test('鼎泰豐'))
})
