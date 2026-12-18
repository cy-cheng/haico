import assert from 'node:assert/strict'
import test from 'node:test'
import type { Candidate, Place, TripView } from '@waymark/contracts'
import { interpretInstruction, interpretSchema, interpretValidator, nearWords, requestText } from './assist.js'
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

test('asking Waymark to find or recommend places is "suggest", with what to look for kept as the member wrote it', () => {
  const none = { places: [], targetId: null, instruction: null, answer: null }
  const validate = interpretValidator([], { text: 'Day 2 下午空著有什麼好去的', repliedText: null, hasLinks: false })
  assert.deepEqual(validate({ ...none, action: 'suggest', instruction: 'Day 2 下午可以去的地方' }), { ok: true, value: { action: 'suggest', instruction: 'Day 2 下午可以去的地方' } })
  assert.deepEqual(validate({ ...none, action: 'suggest' }), { ok: true, value: { action: 'suggest', instruction: 'Day 2 下午空著有什麼好去的' } }, 'the words stand in for a missing restatement')
  assert.ok(interpretSchema.properties.action.enum.includes('suggest'))
  assert.match(interpretInstruction, /"suggest"[\s\S]*save_places[\s\S]*"question"/)
})

test('a search that names a landmark looks the landmark up and lists what is around it, closest first', async () => {
  const at = (lat: number, lng: number) => ({ lat, lng })
  const place = (id: string, coordinates: { lat: number; lng: number }, name = id): Place => ({ id, name, coordinates })
  const calls: string[] = []
  const places = {
    searchPlaces: async (_trip: string, query: string) => { calls.push('search ' + query); return [place('taipei-101', at(25.0339, 121.5645))] },
    searchNear: async (_trip: string, query: string, near: { lat: number; lng: number }, radius?: number) => {
      calls.push(`near ${query} ${near.lat},${near.lng} ${radius}`)
      return query === 'Starbucks' ? [place('far', at(25.05, 121.55), 'Starbucks Far Branch'), place('close', at(25.0340, 121.5646), 'Starbucks Close Branch')] : [place('taipei-101', at(25.0339, 121.5645))]
    },
    facts: async () => { throw new Error('unused') },
  }
  const found = await searchSpec(places, 't', { label: 'Starbucks', city: null, near: 'Taipei 101', note: null }, { center: null, city: 'Taipei' })
  // Branches of the chain the message names: the one nearest the landmark comes first.
  assert.deepEqual(found.options.map(item => item.id), ['close', 'far'])
  // The trip's city is added only when the landmark does not already name it ("Taipei 101" does).
  assert.deepEqual(calls, ['search Taipei 101', 'near Starbucks 25.0339,121.5645 1500'])
  // Without a landmark the search is only biased to the trip's area.
  calls.length = 0
  await searchSpec(places, 't', { label: '鼎泰豐', city: null, near: null, note: null }, { center: at(25.04, 121.53), city: null })
  assert.deepEqual(calls, ['near 鼎泰豐 25.04,121.53 30000'])
  assert.ok(nearWords.test('台北101附近的星巴克') && nearWords.test('Starbucks near Taipei 101') && !nearWords.test('鼎泰豐'))
})

test('the request text labels every accepted day with its number and weekday, and the interpreter is told to keep the member\'s day numbers', () => {
  const stop = (id: string, candidateId: string) => ({ id, candidateId, start: '2027-04-03T09:00:00+08:00', end: '2027-04-03T11:00:00+08:00', sourceIds: [] })
  const day = (date: string, stops: ReturnType<typeof stop>[]) => ({ date, departAt: date + 'T08:00:00+08:00', stops, legs: [], split: null })
  const view = {
    trip: { name: 'Taipei', firstDate: '2027-04-02', lastDate: '2027-04-04', timezone: 'Asia/Taipei', details: null },
    members: [], collection: 'active', pending: [],
    memory: { candidates: [{ ...candidate('npm'), label: 'National Palace Museum' }], summaries: [] },
    accepted: { version: 1, confirmedBy: [], itinerary: { days: [day('2027-04-02', []), day('2027-04-03', [stop('s1', 'npm')]), day('2027-04-04', [])] } },
  } as unknown as TripView
  const text = requestText(view, { text: 'Day 3 可以晚一點出發嗎？', hasLinks: false })
  const plan = JSON.parse(/^acceptedPlan: (.*)$/m.exec(text)![1])
  assert.deepEqual(plan.days.map((item: { day: number; label: string; date: string }) => [item.day, item.label, item.date]), [
    [1, 'Day 1 · Fri 2027-04-02', '2027-04-02'], [2, 'Day 2 · Sat 2027-04-03', '2027-04-03'], [3, 'Day 3 · Sun 2027-04-04', '2027-04-04'],
  ])
  assert.match(plan.days[1].stops[0], /National Palace Museum/)
  assert.match(interpretInstruction, /keep the member's day numbers and dates exactly as written \(Day 3 stays Day 3/)
  assert.match(interpretInstruction, /never resolve a day by guessing which day holds a place/)
})

test('going back to an earlier version is its own action, with a short lead-in in the member\'s language, and is never read as a plan change', () => {
  const validate = interpretValidator([], { text: '我覺得舊的 Day 3 比較好，可以改回上一版嗎？', repliedText: null, hasLinks: false })
  const none = { places: [], targetId: null, instruction: null, answer: null }
  assert.deepEqual(validate({ ...none, action: 'restore', answer: '好的，我列出之前的版本，你可以選一個。' }),
    { ok: true, value: { action: 'restore', answer: '好的，我列出之前的版本，你可以選一個。' } })
  assert.deepEqual(validate({ ...none, action: 'restore' }), { ok: true, value: { action: 'restore', answer: null } })
  assert.deepEqual(validate({ ...none, action: 'restore', answer: 'x'.repeat(500) }), { ok: true, value: { action: 'restore', answer: 'x'.repeat(300) } })
  assert.ok((interpretSchema.properties.action.enum as string[]).includes('restore'))
  assert.match(interpretInstruction, /"restore": they want to go back to, undo to or use an earlier version of the whole plan/)
  assert.match(interpretInstruction, /改回上一版/)
  assert.match(interpretInstruction, /never answer these with "plan"/)
})
