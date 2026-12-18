import assert from 'node:assert/strict'
import test from 'node:test'
import type { Outcome, Place } from '@waymark/contracts'
import { listChat } from '../chat/index.js'
import { migrate, openDatabase, readTrip, seedDemo } from '../db/index.js'
import { usageMigration } from '../usage/index.js'
import type { JobContext } from '../jobs/queue.js'
import { suggestHandler, suggestValidator, type SuggestPayload } from './suggest.js'

// The user study: Waymark "does not help me find places" and leaves gaps empty. A suggestion is a real place, found on the web and on
// Google Maps under a similar name, added to the shortlist marked as Waymark's.

const place = (id: string, name: string): Place => ({ id, name, coordinates: { lat: 25.03 + Math.random() / 100, lng: 121.56 }, city: 'Taipei', primaryType: 'tourist_attraction' })

function run(answer: unknown, search: Record<string, Place[]>, payload: SuggestPayload = { kind: 'suggest', text: '推薦下午可以去的地方', date: '2026-11-21' }) {
  const db = openDatabase(':memory:')
  seedDemo(db)
  migrate(db, [usageMigration])
  const view = readTrip(db, 'taipei')!
  const asked: string[] = []
  const handler = suggestHandler({ db, adapters: {
    model: () => ({ async generate(input) { asked.push(input.text); assert.equal(input.web, true); return answer } }),
    places: () => ({ async searchPlaces(_trip: string, query: string) { return search[query] ?? [] }, async facts() { return [] } }) as never,
  } })
  const ctx = {
    job: { id: 'job-1', tripId: 'taipei', memberId: view.members[0].id, kind: 'suggest', payload, meta: { requestSourceId: null }, attempt: 1, maxAttempts: 1 },
    db, signal: new AbortController().signal, isCurrent: () => true, commit: (work: () => Outcome) => work(),
  } as JobContext<SuggestPayload>
  return { db, view, asked, result: handler.run(ctx) }
}

test('a suggestion found on Google Maps under a similar name joins the shortlist, marked as Waymark\'s, with its reason and pages', async () => {
  const answer = { answer: { note: '找了大稻埕附近下午可以逛的地方。', places: [
    { name: '迪化街', city: '台北', reason: 'Mia 想逛老街，下午 14:00 後剛好有空。' },
    { name: '橘之鄉蜜餞形象館', city: '宜蘭', reason: '會被找成別的店，不能加。' },
  ] }, citations: [{ url: 'https://example.com/dihua', title: 'Dihua Street guide' }] }
  const { db, asked, result } = run(answer, {
    '迪化街 台北': [place('g-dihua', '迪化街')],
    '橘之鄉蜜餞形象館 宜蘭': [place('g-cafe', 'Agrioz Cafe')],
  })
  const outcome = await result
  assert.equal(outcome.kind, 'suggestions')
  assert.ok(asked[0].includes('推薦下午可以去的地方') && asked[0].includes('freeTime'))
  const trip = readTrip(db, 'taipei')!
  const added = trip.memory.candidates.filter(candidate => candidate.suggested)
  assert.deepEqual(added.map(candidate => candidate.place?.id), ['g-dihua'], 'an unrelated search answer is not added')
  assert.equal(added[0].state, 'resolved')
  assert.equal(added[0].suggested!.reason, 'Mia 想逛老街，下午 14:00 後剛好有空。')
  assert.deepEqual(added[0].suggested!.links, [{ url: 'https://example.com/dihua', title: 'Dihua Street guide' }])
  assert.ok(trip.memory.sources.some(source => added[0].sourceIds.includes(source.id)), 'it has a source')
  const chat = listChat(db, 'taipei').entries
  assert.ok(chat.some(entry => entry.kind === 'suggestions' && entry.candidateIds[0] === added[0].id))
})

test('a place already on the shortlist is not suggested again, and nothing found says so', async () => {
  const db0 = openDatabase(':memory:')
  seedDemo(db0)
  const existing = readTrip(db0, 'taipei')!.memory.candidates.find(candidate => candidate.place)!
  const { db, result } = run({ places: [{ name: existing.place!.name, city: null, reason: 'Again' }], note: '' }, { [existing.place!.name]: [existing.place!] })
  const outcome = await result
  assert.deepEqual(outcome, { kind: 'suggestions', candidateIds: [], note: `No new places were found. ${existing.place!.name} is already on the list or skipped.` })
  assert.equal(readTrip(db, 'taipei')!.memory.candidates.filter(candidate => candidate.suggested).length, 0)
})

test('the answer check drops links from the text and asks for a reason', () => {
  const check = suggestValidator()
  const bad = check({ places: [{ name: 'X', city: null, reason: '' }], note: '' })
  assert.ok(!bad.ok)
  const good = check({ places: [{ name: 'X [site](https://x.y)', city: null, reason: 'Nice https://spam.example view' }], note: 'n' })
  assert.ok(good.ok && good.value.places[0].name === 'X site' && good.value.places[0].reason === 'Nice view')
})

test('a suggestion Google lists under its other name is still found, and one found under neither name is named in the note', async () => {
  // The user study: "推薦奈良町附近的咖啡廳" answered "I looked for cafés…" with no names, because Google knew the cafés by their Japanese names.
  const answer = { note: '找了奈良町附近的咖啡廳。', places: [
    { name: 'Naramachi Coffee', otherName: 'ならまち珈琲', city: '奈良', reason: 'Chloe 想坐一小時。' },
    { name: 'Nowhere Cafe', otherName: '', city: '奈良', reason: '找不到。' },
  ] }
  const { db, result } = run(answer, { 'Naramachi Coffee 奈良': [], 'ならまち珈琲 奈良': [place('g-nara', 'ならまち珈琲')] })
  const outcome = await result
  const added = readTrip(db, 'taipei')!.memory.candidates.filter(candidate => candidate.suggested)
  assert.deepEqual(added.map(candidate => candidate.place?.id), ['g-nara'])
  assert.equal(outcome.kind === 'suggestions' && outcome.note, '找了奈良町附近的咖啡廳。', 'a search that added places keeps its own note')

  const none = run({ note: '找了奈良町附近的咖啡廳。', places: [{ name: 'Nowhere Cafe', otherName: '', city: '奈良', reason: '找不到。' }] }, {})
  const empty = await none.result
  assert.ok(empty.kind === 'suggestions' && empty.candidateIds.length === 0)
  assert.match(empty.kind === 'suggestions' ? empty.note : '', /Nowhere Cafe could not be found on Google Maps/)
})
