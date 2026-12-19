import assert from 'node:assert/strict'
import test from 'node:test'
import { openDatabase, readTrip, seedDemo } from '../db/index.js'
import { english, traditionalChinese } from './language.js'
import { statedWishes, unmetWishes, wishesIn } from './wishes.js'

test('the end of the day and the stops a day may have are read from the members\' words', () => {
  assert.deepEqual(wishesIn('晚上 8 點前結束', null).map(wish => wish.kind === 'end_by' && wish.minutes), [20 * 60])
  assert.deepEqual(wishesIn('8點前回飯店', null).map(wish => wish.kind === 'end_by' && wish.minutes), [20 * 60], 'a day ends in the evening')
  assert.deepEqual(wishesIn('九點半以前要回到民宿', null).map(wish => wish.kind === 'end_by' && wish.minutes), [21 * 60 + 30])
  assert.deepEqual(wishesIn('20:00 前結束', null).map(wish => wish.kind === 'end_by' && wish.minutes), [20 * 60])
  assert.deepEqual(wishesIn('we should be back by 8pm', null).map(wish => wish.kind === 'end_by' && wish.minutes), [20 * 60])
  assert.deepEqual(wishesIn('每天不超過 6 站', null).map(wish => wish.kind === 'max_stops' && wish.count), [6])
  assert.deepEqual(wishesIn('at most 5 stops a day', null).map(wish => wish.kind === 'max_stops' && wish.count), [5])
  assert.deepEqual(wishesIn('下午 3 點以後再去奈良町', null), [], 'a time to start is not an end')
  assert.deepEqual(wishesIn('早上 9 點前到東大寺', null), [], 'arriving somewhere is not ending the day')
})

function trip(pace: string[]) {
  const db = openDatabase(':memory:')
  seedDemo(db)
  const view = readTrip(db, 'taipei')!
  db.close()
  view.trip.details = { cities: [], stay: null, flights: null, ...(view.trip.details ?? {}), pace }
  return view
}

test('a day that runs past the stated end, or has too many stops, is warned about, with plan B to keep the wish', () => {
  const view = trip(['晚上 8 點前結束'])
  const preview = structuredClone(view.accepted!.itinerary)
  const day = preview.days.find(item => item.stops.length > 0)!
  const last = day.stops.at(-1)!
  last.end = `${day.date}T21:00:00+08:00`
  const result = unmetWishes(view, preview, traditionalChinese, view.accepted!.itinerary)
  assert.equal(result.warnings.length, 1)
  assert.equal(result.warnings[0].code, 'WISH_UNMET')
  assert.match(result.warnings[0].message, /21:00 才結束，沒照行程設定的「晚上 8 點前結束」/)
  assert.match(result.alternative!.label, /20:00 前結束/)
  // Days the plan did not change are not warned about again.
  assert.deepEqual(unmetWishes(view, view.accepted!.itinerary, english, view.accepted!.itinerary).warnings, [])
})

test('a member\'s confirmed preference counts and names them; the strictest wish of a kind wins', () => {
  const view = trip(['每天不超過 6 站'])
  view.memory.preferences.push({ id: 'p1', memberId: view.members[0].id, text: '一天最多 2 個景點', confirmed: true, sourceIds: [] },
    { id: 'p2', memberId: view.members[0].id, text: 'not confirmed: at most 1 stop a day', confirmed: false, sourceIds: [] })
  const wishes = statedWishes(view)
  assert.deepEqual(wishes.map(wish => wish.kind === 'max_stops' && [wish.count, wish.who]), [[2, view.members[0].name]])
})
