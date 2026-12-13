import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Candidate, Place, TripView } from '@waymark/contracts'
import { TripError } from '../review/service.js'
import { buildBranchPicker, buildPlaceCard, parseCardComponent } from './cards.js'
import { alex, ben, buttons, channelId, demoView, description, guildId, idOf, labels, mia, setupCards, tripId } from './card-test-support.js'

// The place card of a chain with other branches: Other branches opens a private list, a tap in it switches the place for everyone.

const wanhua: Place = { id: 'csv-wanhua', name: 'Chun Shui Tang Lungshan Temple Branch', coordinates: { lat: 25.0365, lng: 121.5002 }, city: 'Taipei' }
const station: Place = { id: 'csv-station', name: 'Chun Shui Tang Taipei Station Branch', coordinates: { lat: 25.0478, lng: 121.517 }, city: 'Taipei' }
const xinyi: Place = { id: 'csv-xinyi', name: 'Chun Shui Tang Xinyi Branch', coordinates: { lat: 25.033, lng: 121.565 }, city: 'Taipei' }

const chain = (): Candidate => ({
  id: 'cst', label: wanhua.name, state: 'resolved', place: wanhua, choices: [], sourceIds: ['m2'],
  votes: [{ memberId: 'mia', value: 'heart' }],
  alternatives: [{ id: station.id, name: station.name, address: 'Zhongxiao W Rd', distanceMeters: 1900 }, { id: xinyi.id, name: xinyi.name, distanceMeters: 5200 }],
})

function setup(view: TripView = demoView()) {
  view.memory.candidates.push(chain())
  const made = setupCards(view)
  made.trips.hooks.places = [wanhua, station, xinyi]
  return made
}

test('the place card has Other branches only when branches were kept, and every custom id is valid', () => {
  const view = demoView()
  view.memory.candidates.push(chain())
  const card = buildPlaceCard(view, view.memory.candidates.find(item => item.id === 'cst')!, 'https://waymark.example.test')
  assert.ok(labels(card).some(([label]) => label === 'Other branches · 2'))
  assert.equal(card.components.length <= 5, true)
  for (const item of buttons(card)) if ('custom_id' in item) assert.match(item.custom_id, /^wm:place:[a-z]+:taipei:[A-Za-z0-9_-]{1,40}$/)
  const component = parseCardComponent(idOf(card, /^Other branches/))
  assert.deepEqual(component, { kind: 'place', action: 'branches', tripId, target: 'cst' })

  const plain = buildPlaceCard(view, view.memory.candidates.find(item => item.id === 'tamsui')!, 'https://waymark.example.test')
  assert.ok(!labels(plain).some(([label]) => /branches/i.test(String(label))))
  assert.ok(!buttons(plain).some(item => 'custom_id' in item && item.custom_id.includes(':branches:')))
  // The list of a card with no alternatives is never built, but one with none shows no button even when the array is empty.
  const empty = view.memory.candidates.find(item => item.id === 'cst')!
  empty.alternatives = []
  assert.ok(!labels(buildPlaceCard(view, empty, 'https://waymark.example.test')).some(([label]) => /branches/i.test(String(label))))
})

test('the branch list is private, numbers the branches with their address and distance, and stays inside Discord limits', () => {
  const picker = buildBranchPicker(tripId, chain(), chain().alternatives!)
  assert.equal(picker.flags, 64)
  assert.match(picker.embeds[0].title, /Other branches of Chun Shui Tang Lungshan Temple Branch/)
  assert.match(description(picker), /1\. \*\*Chun Shui Tang Taipei Station Branch\*\* · Zhongxiao W Rd · 1\.9 km from the landmark/)
  assert.match(description(picker), /2\. \*\*Chun Shui Tang Xinyi Branch\*\* · 5\.2 km from the landmark/)
  assert.deepEqual(buttons(picker).map(item => 'custom_id' in item ? item.custom_id : null), [`wm:place:switch:${tripId}:0`, `wm:place:switch:${tripId}:1`])
  for (const item of buttons(picker)) assert.ok(item.label!.length <= 80)
  const many = Array.from({ length: 8 }, (_, index) => ({ id: `b${index}`, name: 'x'.repeat(200) }))
  const crowded = buildBranchPicker(tripId, chain(), many)
  assert.equal(buttons(crowded).length, 4)
  assert.ok(crowded.components.length <= 5 && crowded.components[0].components.length <= 5)
  assert.ok(crowded.embeds[0].title.length <= 256 && description(crowded).length <= 4096)
})

test('Ben taps Other branches, then a branch: the place switches for everyone, the public card shows the correction and the original message', async () => {
  const { cards, sent, trips, click } = setup()
  const address = await cards.postCandidateCard(mia, tripId, 'cst', channelId, guildId)
  const card = sent.posts.at(-1)!.message
  assert.match(sent.posts.at(-1)!.message.embeds[0].title, /Lungshan Temple Branch/)

  await cards.handle(click(ben, idOf(card, /^Other branches/), address))
  const list = sent.replies.at(-1)!
  assert.equal(list.message.flags, 64)
  assert.equal(trips.calls.length, 0, 'opening the list changes nothing')

  await cards.handle(click(ben, idOf(list.message, /^1\./), list.address))
  const call = trips.calls.at(-1)!
  assert.equal(call.actor, 'ben')
  assert.deepEqual(call.cmd, { kind: 'edit_memory', memoryRevision: 4, edit: { kind: 'switch_branch', candidateId: 'cst', placeId: 'csv-station' } })

  // The public card was edited.
  const shown = sent.edits.at(-1)!
  assert.deepEqual(shown.address, address)
  assert.equal(shown.message.embeds[0].title, station.name)
  const changed = shown.message.embeds[0].fields!.find(field => field.name === 'Changed')!
  assert.match(changed.value, /^Ben changed this from Chun Shui Tang Lungshan Temple Branch to Chun Shui Tang Taipei Station Branch · <t:\d+:R>$/)
  assert.match(shown.message.embeds[0].fields!.find(field => field.name === 'Original post')!.value, /This riverside cafe looks lovely/)
  assert.ok(labels(shown.message).some(([label]) => label === 'Other branches · 2'), 'the branch that was left is on the list')
  // The votes stay.
  assert.ok(labels(shown.message).some(([label]) => label === 'Must go 1'))

  // The private list is answered and used up.
  assert.match(sent.updates.at(-1)!.message.embeds[0].title, /Switched to Chun Shui Tang Taipei Station Branch/)
  assert.match(sent.updates.at(-1)!.message.embeds[0].description!, /Anyone can switch it back/)
  await cards.handle(click(ben, idOf(list.message, /^1\./), list.address))
  assert.equal(sent.replies.at(-1)!.message.embeds[0].title, 'That list has expired')
  assert.equal(trips.calls.filter(item => item.cmd.kind === 'edit_memory').length, 1)
})

test('a branch someone else already switched to is answered with a note and sends no second edit', async () => {
  const { cards, sent, trips, click } = setup()
  const address = await cards.postCandidateCard(mia, tripId, 'cst', channelId, guildId)
  await cards.handle(click(ben, idOf(sent.posts.at(-1)!.message, /^Other branches/), address))
  const list = sent.replies.at(-1)!
  // Alex opens a list too and switches to the Xinyi branch first.
  await cards.handle(click(alex, idOf(sent.posts.at(-1)!.message, /^Other branches/), address))
  const alexList = sent.replies.at(-1)!
  await cards.handle(click(alex, idOf(alexList.message, /^2\./), alexList.address))
  assert.equal(trips.view.memory.candidates.find(item => item.id === 'cst')!.place?.id, 'csv-xinyi')
  // Ben then presses the Xinyi branch of his older list: the place is already there.
  await cards.handle(click(ben, idOf(list.message, /^2\./), list.address))
  assert.equal(sent.updates.at(-1)!.message.embeds[0].title, 'Already on this branch')
  assert.equal(trips.calls.filter(item => item.cmd.kind === 'edit_memory').length, 1)
})

test('the list belongs to the member who opened it, and a place that was removed cannot be switched', async () => {
  const { cards, sent, trips, click } = setup()
  const address = await cards.postCandidateCard(mia, tripId, 'cst', channelId, guildId)
  await cards.handle(click(ben, idOf(sent.posts.at(-1)!.message, /^Other branches/), address))
  const list = sent.replies.at(-1)!
  await assert.rejects(cards.handle(click(alex, idOf(list.message, /^1\./), list.address)),
    error => error instanceof TripError && error.code === 'FORBIDDEN')
  trips.view.memory.candidates.find(item => item.id === 'cst')!.state = 'excluded'
  await cards.handle(click(ben, idOf(list.message, /^1\./), list.address))
  assert.equal(sent.updates.at(-1)!.message.embeds[0].title, 'This place is no longer on the list')
  assert.equal(trips.calls.length, 0)
})

test('a place that is in the accepted plan says so when it is switched', async () => {
  const view = demoView()
  view.accepted = { version: 1, confirmedBy: [], itinerary: { days: [{ date: '2026-11-20', departAt: '', split: null, legs: [],
    stops: [{ id: 'st1', candidateId: 'cst', start: '', end: '', sourceIds: [] }] }] } } as never
  const { cards, sent, click } = setup(view)
  const address = await cards.postCandidateCard(mia, tripId, 'cst', channelId, guildId)
  await cards.handle(click(ben, idOf(sent.posts.at(-1)!.message, /^Other branches/), address))
  const list = sent.replies.at(-1)!
  await cards.handle(click(ben, idOf(list.message, /^1\./), list.address))
  assert.match(sent.updates.at(-1)!.message.embeds[0].description!, /in the plan, so the plan now shows this branch/)
})
