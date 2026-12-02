// Builds player/sample-transcript.json by calling the real card builders (apps/server/src/discord/cards.ts and review-cards.ts).
// Run from milestone3/:  node --import tsx tools/discord-sim/player/make-sample.ts
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Candidate, Itinerary, Proposal, TripView } from '@waymark/contracts'
import {
  buildClarifyCard, buildGenerateCard, buildPlaceCard, buildPlacePicker, buildPollCard, buildScopeCard, buildSummaryCard,
  buildVenueModal, buildEditModal,
} from '../../../apps/server/src/discord/cards.ts'
import {
  buildCalendarLinkNote, buildChangeProposalCard, buildFinishDialog, buildSavedNote, buildVersionCard, type ReviewMessage,
} from '../../../apps/server/src/discord/review-cards.ts'

const here = dirname(fileURLToPath(import.meta.url))
const appOrigin = 'https://waymark.example.test'
const tripId = 'taipei'
const startedAt = '2026-11-18T11:00:00.000Z'
const t0 = Date.parse(startedAt)
const epoch = 1_420_070_400_000n
let counter = 0
// A real Discord-style snowflake for the moment `t` ms after the start, so the cards' time-from-snowflake logic gives sensible clocks.
const snow = (t: number) => String((BigInt(t0 + t) - epoch << 22n) + BigInt(++counter))
const iso = (t: number) => new Date(t0 + t).toISOString()

const guild = { id: '800000000000000001', name: 'Taipei Trip Crew' }
const channel = { id: '700000000000000001', name: 'taipei-nov-trip' }
const bot = { id: '900000000000000099', name: 'Waymark' }
const D = { mia: '910000000000000001', alex: '910000000000000002', ben: '910000000000000003', yuki: '910000000000000004' }
const members = [
  { id: D.alex, key: 'alex', name: 'Alex', role: 'organizer' },
  { id: D.mia, key: 'mia', name: 'Mia', role: 'member' },
  { id: D.ben, key: 'ben', name: 'Ben', role: 'member' },
  { id: D.yuki, key: 'yuki', name: 'Yuki', role: 'member' },
]
const mention = `<@${bot.id}>`

const places = [
  { id: 'pl-dadaocheng', name: 'Danshui Riverside Café', coordinates: { lat: 25.167, lng: 121.4425 }, city: 'New Taipei', address: 'No. 12 Gongming St, Tamsui' },
  { id: 'pl-riverside', name: 'Dadaocheng Riverside Park', coordinates: { lat: 25.0565, lng: 121.5085 }, city: 'Taipei', address: 'Dadaocheng Wharf' },
]

let view: TripView = {
  trip: { id: tripId, name: 'New Taipei in November', channelId: channel.id, timezone: 'Asia/Taipei', firstDate: '2026-11-20', lastDate: '2026-11-22' } as TripView['trip'],
  members: [{ id: 'alex', name: 'Alex' }, { id: 'mia', name: 'Mia' }, { id: 'ben', name: 'Ben' }, { id: 'yuki', name: 'Yuki' }] as TripView['members'],
  collection: 'inactive', epoch: 0, scope: null,
  memory: { revision: 1, candidates: [], preferences: [], sources: [], summaries: [] },
  accepted: null, pending: [],
}

const events: any[] = []
const id = { alex: 'alex', mia: 'mia', ben: 'ben', yuki: 'yuki' }
const body = (m: ReviewMessage) => ({ content: m.content, embeds: m.embeds, components: m.components, ...(m.flags ? { flags: m.flags } : {}) })
const idOf = (m: ReviewMessage, label: string | RegExp) => {
  const b = m.components.flatMap(r => r.components).find(c => typeof label === 'string' ? c.label === label : label.test(c.label))
  if (!b || !('custom_id' in b)) throw new Error('no button ' + label)
  return { customId: b.custom_id, label: b.label }
}
function say(t: number, from: keyof typeof D, content: string, replyTo: string | null = null) {
  const mid = snow(t)
  events.push({ t, type: 'message', id: mid, authorId: D[from], content, replyTo, attachments: [] })
  return mid
}
function post(t: number, m: ReviewMessage, replyTo: string | null = null) {
  const mid = snow(t)
  events.push({ t, type: 'bot_post', id: mid, body: body(m), replyTo })
  return mid
}
const edit = (t: number, mid: string, m: ReviewMessage) => events.push({ t, type: 'bot_edit', id: mid, body: body(m) })
function click(t: number, from: keyof typeof D, messageId: string, m: ReviewMessage, label: string | RegExp) {
  events.push({ t, type: 'click', userId: D[from], messageId, ...idOf(m, label) })
}
function ephemeral(t: number, to: keyof typeof D, m: ReviewMessage, inReplyToClick: string | null) {
  const mid = snow(t)
  events.push({ t, type: 'ephemeral', id: mid, userId: D[to], body: body(m), inReplyToClick })
  return mid
}
const job = (t: number, jobId: string, kind: string, state: string) => events.push({ t, type: 'job', jobId, kind, state })

function stop(sid: string, candidateId: string, day: string, from: string, to: string) {
  return { id: sid, candidateId, start: `${day}T${from}:00+08:00`, end: `${day}T${to}:00+08:00`, sourceIds: ['m-mia'] }
}
const day = (date: string, departAt: string, stops: any[]) => ({ date, departAt: `${date}T${departAt}:00+08:00`, stops, legs: [], split: null })
const proposal = (pid: string, status: Proposal['status'], itinerary: Itinerary, sourceIds: string[], differences: string[]): Proposal => ({
  id: pid, base: { planVersion: 0, memoryRevision: view.memory.revision }, status, warnings: [], sourceIds, differences, preview: itinerary,
})

// ------------------------------------------------------------------------------------------------ #18 first mention
const mention1 = say(1500, 'mia', `${mention} 幫我們排新北三天兩夜的行程好嗎？ We have a few ideas already.`)
let scopeState = { mode: 'first' as const, anchorMessageId: mention1, replyMessageId: null, earlier: { count: 23, capped: false, since: iso(-3600_000) }, since: null }
const scope1 = buildScopeCard(view, scopeState, appOrigin)
const scopeId = post(3200, scope1, mention1)
click(9000, 'mia', scopeId, scope1, /^From now on/)
view = { ...view, collection: 'active', epoch: 1, scope: { mode: 'now' } as any }
edit(9600, scopeId, buildScopeCard(view, scopeState, appOrigin))

// ------------------------------------------------------------------------------------------------ places
const miaShare = 'Day 2 午餐想吃這個！ https://www.instagram.com/reel/C9x2kQ 淡水老街的鐵蛋和魚丸湯'
const miaT = 16000
const miaMsg = say(miaT, 'mia', miaShare)
const tamsui: Candidate = {
  id: 'tamsui', label: 'Tamsui Old Street', state: 'resolved', sourceIds: ['m-mia'], choices: [], votes: [{ memberId: 'mia', value: 'heart' }],
  place: { id: 'pl-tamsui', name: 'Tamsui Old Street', coordinates: { lat: 25.1689, lng: 121.4441 }, city: 'New Taipei', address: 'Zhongzheng Rd, Tamsui District' },
  tags: ['Food', 'District'], description: 'A narrow lane packed with iron eggs and fish ball soup, steps from the river.',
  photoUrl: 'https://lh3.googleusercontent.com/place-photos/tamsui-old-street=w640',
}
view.memory.sources.push({
  id: 'm-mia', authorId: 'mia', text: miaShare, at: iso(miaT), origin: 'discord', url: `https://discord.com/channels/${guild.id}/${channel.id}/${miaMsg}`,
  sharedPost: { url: 'https://www.instagram.com/reel/C9x2kQ', platform: 'Instagram Reel', author: 'taipei.eats', thumbnailUrl: null },
})
view.memory.candidates.push(tamsui)
view.memory.revision += 1
const tamsuiCard = buildPlaceCard(view, tamsui, appOrigin)
const tamsuiId = post(21000, tamsuiCard, miaMsg)

const benT = 27000
const benMsg = say(benT, 'ben', '這家河邊咖啡廳看起來很讚，先存起來 This riverside cafe looks lovely, saving it! https://maps.app.goo.gl/riverside')
const riverside: Candidate = {
  id: 'riverside', label: 'Danshui Riverside Café', state: 'resolved', sourceIds: ['m-ben'], choices: [], votes: [{ memberId: 'ben', value: 'check' }],
  place: places[0], tags: ['Café', 'Waterfront'], description: 'Window seats over the Tamsui river mouth. Good at sunset.',
  photoUrl: 'https://lh3.googleusercontent.com/place-photos/riverside-cafe-unavailable=w640',
}
view.memory.sources.push({
  id: 'm-ben', authorId: 'ben', text: 'This riverside cafe looks lovely, saving it! https://maps.app.goo.gl/riverside', at: iso(benT), origin: 'discord',
  url: `https://discord.com/channels/${guild.id}/${channel.id}/${benMsg}`,
})
view.memory.candidates.push(riverside)
view.memory.revision += 1
const riversideCard = buildPlaceCard(view, riverside, appOrigin)
const riversideId = post(31000, riversideCard, benMsg)

// Alex votes on the Tamsui card.
click(38000, 'alex', tamsuiId, tamsuiCard, '1')
tamsui.votes.push({ memberId: 'alex', value: 'heart' })
view.memory.revision += 1
const tamsuiCard2 = buildPlaceCard(view, tamsui, appOrigin)
edit(38600, tamsuiId, tamsuiCard2)

// ------------------------------------------------------------------------------------------------ #22 needs details, modal, private picker
const yukiT = 45000
const yukiMsg = say(yukiT, 'yuki', '晚上想去上次那間河邊的咖啡廳，台北101附近的星巴克也行 😄 https://www.threads.net/@nightwalker/post/abc')
const vague: Candidate = {
  id: 'vague', label: '河邊的咖啡廳', state: 'unresolved', sourceIds: ['m-yuki'], place: null, votes: [],
  choices: [{ id: 'pl-x1', name: 'Starbucks Taipei 101', coordinates: null }, { id: 'pl-x2', name: 'Starbucks Riverside', coordinates: null }],
}
view.memory.sources.push({
  id: 'm-yuki', authorId: 'yuki', text: '晚上想去上次那間河邊的咖啡廳，台北101附近的星巴克也行 😄', at: iso(yukiT), origin: 'discord', url: null,
  sharedPost: { url: 'https://www.threads.net/@nightwalker/post/abc', platform: 'Threads', author: 'nightwalker', thumbnailUrl: null },
})
view.memory.candidates.push(vague)
view.memory.revision += 1
const clarify1 = buildClarifyCard(view, vague, appOrigin)
const clarifyId = post(49000, clarify1, yukiMsg)
click(56000, 'yuki', clarifyId, clarify1, 'Add place')
const modal = buildVenueModal(tripId, vague)
events.push({ t: 56400, type: 'modal_open', userId: D.yuki, messageId: clarifyId, modal })
events.push({ t: 63000, type: 'modal_submit', userId: D.yuki, messageId: clarifyId, customId: modal.custom_id, fields: { query: '淡水河岸咖啡' } })
const picker = buildPlacePicker(tripId, '淡水河岸咖啡', places)
const pickerId = ephemeral(64000, 'yuki', picker, clarifyId)
click(70000, 'yuki', pickerId, picker, /^1\./)
const clarified = buildClarifyCard(view, vague, appOrigin, { placeId: 'pl-dadaocheng', name: places[0].name, area: 'Tamsui', by: 'yuki' })
edit(70800, clarifyId, clarified)
click(76000, 'yuki', clarifyId, clarified, 'Add to shortlist')
vague.state = 'resolved'; vague.place = places[0]; view.memory.revision += 1
edit(76700, clarifyId, buildClarifyCard(view, vague, appOrigin))

// ------------------------------------------------------------------------------------------------ #18 summary chooser, #12 summary + poll
const alexAsk = say(84000, 'alex', `${mention} 可以整理一下我們剛剛討論的嗎？ Summarize what we've decided so far.`, miaMsg)
scopeState = { mode: 'summary' as any, anchorMessageId: alexAsk, replyMessageId: miaMsg, earlier: null, since: null }
view = { ...view, collection: 'active' }
const chooser = buildScopeCard(view, scopeState, appOrigin)
const chooserId = post(86000, chooser, alexAsk)
click(93000, 'alex', chooserId, chooser, 'Since last summary')
edit(93500, chooserId, buildScopeCard(view, { ...scopeState, summarizing: { choice: 'here', by: 'alex' } } as any, appOrigin))
job(93600, 'job-sum', 'summarize', 'queued')
job(94200, 'job-sum', 'summarize', 'running')
job(112000, 'job-sum', 'summarize', 'done')
edit(112500, chooserId, buildScopeCard(view, { ...scopeState, summarized: 'here' } as any, appOrigin))
view.memory.summaries.push({
  id: 's1', range: { mode: 'all_earlier' }, firstAt: iso(16000), lastAt: iso(84000), messageCount: 14,
  notes: [
    { id: 'n1', state: 'decided', text: 'Day 2 lunch at Tamsui Old Street', sourceIds: ['m-mia'] },
    { id: 'n2', state: 'decided', text: 'Evening at the Tamsui riverside café, window seats if possible', sourceIds: ['m-ben'] },
    { id: 'n3', state: 'undecided', text: 'Day 3 afternoon: Dadaocheng stroll or Fisherman\'s Wharf?', sourceIds: [] },
    { id: 'n4', state: 'undecided', text: 'Who is bringing the portable charger for the long train rides? https://example.com/charger', sourceIds: [] },
  ],
  poll: { id: 'poll1', question: 'Day 3 afternoon', options: [
    { id: 'dadaocheng', label: 'Stroll in Dadaocheng', voterIds: [] },
    { id: 'wharf', label: 'Fisherman\'s Wharf at sunset', voterIds: [] },
    { id: 'beitou', label: 'Beitou hot springs', voterIds: [] },
  ] },
})
const summary = view.memory.summaries[0]
const summaryCard = buildSummaryCard(view, summary, appOrigin)
const summaryId = post(114000, summaryCard, alexAsk)
const pollCard = buildPollCard(view, summary)!
const pollId = post(114800, pollCard)
click(121000, 'ben', pollId, pollCard, /Stroll in Dadaocheng/)
summary.poll!.options[0].voterIds.push('ben')
edit(121700, pollId, buildPollCard(view, summary)!)
click(125000, 'mia', pollId, pollCard, /Beitou/)
summary.poll!.options[2].voterIds.push('mia')
edit(125700, pollId, buildPollCard(view, summary)!)

// ------------------------------------------------------------------------------------------------ #19 generate, Edit modal, #20 proposal
say(131000, 'alex', '好，那就先排一版出來看看！')
click(136000, 'alex', summaryId, summaryCard, 'Generate plan')
edit(136600, summaryId, buildSummaryCard(view, summary, appOrigin, 'plan'))
const working = buildGenerateCard(view, { kind: 'working', status: 'queued', by: 'alex', summaryMessages: 14 }, appOrigin)
const generateId = post(137500, working, summaryId)
job(137600, 'job-plan', 'plan', 'queued')
job(138200, 'job-plan', 'plan', 'running')
edit(150000, generateId, buildGenerateCard(view, { kind: 'working', status: 'running', by: 'alex', summaryMessages: 14 }, appOrigin))
const p1 = proposal('p1', 'pending', { days: [
  day('2026-11-20', '09:00', [stop('s1', 'tamsui', '2026-11-20', '12:00', '13:30'), stop('s2', 'riverside', '2026-11-20', '17:30', '19:00')]),
  day('2026-11-21', '09:00', [stop('s3', 'vague', '2026-11-21', '15:00', '16:30')]),
] }, ['m-mia', 'm-ben'], ['Day 1: Tamsui Old Street at 12:00', 'Day 1: Danshui Riverside Café at 17:30'])
job(171000, 'job-plan', 'plan', 'done')
const p1Card = buildChangeProposalCard(view, p1, appOrigin)
const p1Id = snow(171800)
const ready1 = buildGenerateCard(view, { kind: 'ready', proposal: p1, reviewUrl: `https://discord.com/channels/${guild.id}/${channel.id}/${p1Id}` }, appOrigin)
edit(171400, generateId, ready1)
events.push({ t: 171800, type: 'bot_post', id: p1Id, body: body(p1Card), replyTo: null })

// Mia edits the draft through the modal.
click(180000, 'mia', generateId, ready1, 'Edit')
const editModal = buildEditModal(tripId, 'p1')
events.push({ t: 180400, type: 'modal_open', userId: D.mia, messageId: generateId, modal: editModal })
events.push({ t: 190000, type: 'modal_submit', userId: D.mia, messageId: generateId, customId: editModal.custom_id,
  fields: { instruction: 'Start Day 2 at 11:00, move the riverside café to Day 2 sunset, and skip Dadaocheng.' } })
job(190500, 'job-rev', 'plan', 'queued')
job(191000, 'job-rev', 'plan', 'running')
const p2 = proposal('p2', 'pending', { days: [
  day('2026-11-20', '09:00', [stop('s1', 'tamsui', '2026-11-20', '12:00', '13:30')]),
  day('2026-11-21', '11:00', [stop('s4', 'riverside', '2026-11-21', '16:30', '18:00'), stop('s3', 'vague', '2026-11-21', '18:30', '20:00')]),
] }, ['m-mia', 'm-ben'], ['Day 2 starts at 11:00', 'Moved riverside café to Day 2'])
p2.warnings = [{ code: 'TRAVEL_TIME', message: 'About 45 minutes between Tamsui and the café; leave early.' } as any]
job(209000, 'job-rev', 'plan', 'done')
const stale1 = buildChangeProposalCard(view, { ...p1, status: 'stale' }, appOrigin)
edit(209400, p1Id, stale1)
const p2Id = snow(210400)
const ready2 = buildGenerateCard(view, { kind: 'ready', proposal: p2, reviewUrl: `https://discord.com/channels/${guild.id}/${channel.id}/${p2Id}` }, appOrigin)
edit(209800, generateId, ready2)
const p2Card = buildChangeProposalCard(view, p2, appOrigin)
events.push({ t: 210400, type: 'bot_post', id: p2Id, body: body(p2Card), replyTo: null })

// Apply, #21 confirm, Save & finish.
click(222000, 'alex', p2Id, p2Card, 'Apply')
p2.status = 'accepted'
view = { ...view, accepted: { version: 1, itinerary: p2.preview, confirmedBy: [] }, pending: [] }
const applied = buildChangeProposalCard(view, p2, appOrigin)
edit(222800, p2Id, applied)
click(229000, 'alex', p2Id, applied, 'Confirm version')
const versionCard = buildVersionCard(view, p2, appOrigin)
const versionId = post(229800, versionCard, p2Id)
click(236000, 'mia', versionId, versionCard, 'Confirm')
view = { ...view, accepted: { ...view.accepted!, confirmedBy: ['mia'] } }
edit(236700, versionId, buildVersionCard(view, p2, appOrigin))
click(241000, 'ben', versionId, versionCard, 'Confirm')
view = { ...view, accepted: { ...view.accepted!, confirmedBy: ['mia', 'ben'] } }
const versionCard2 = buildVersionCard(view, p2, appOrigin)
edit(241700, versionId, versionCard2)
click(248000, 'alex', versionId, versionCard2, 'Save & finish')
const finishDialog = buildFinishDialog(view, p2)
const finishId = ephemeral(248800, 'alex', finishDialog, versionId)
click(255000, 'alex', finishId, finishDialog, 'Save & finish')
view = { ...view, collection: 'paused' }
edit(255700, finishId, buildSavedNote(view, 1))
const savedVersion = buildVersionCard(view, p2, appOrigin)
edit(255900, versionId, savedVersion)
click(262000, 'mia', versionId, savedVersion, 'Download .ics')
ephemeral(262800, 'mia', buildCalendarLinkNote(1, { url: `${appOrigin}/api/v1/trips/${tripId}/versions/1.ics?sig=demo`, expiresAt: iso(262800 + 15 * 60_000) }), versionId)

// ------------------------------------------------------------------------------------------------ write
events.sort((a, b) => a.t - b.t)
const transcript = {
  meta: {
    trip: { id: tripId, name: view.trip.name, timezone: view.trip.timezone, firstDate: view.trip.firstDate, lastDate: view.trip.lastDate },
    channel, guild, bot, members, startedAt,
    providers: { model: 'anthropic/claude-sonnet-4.5 (sample)', planning: 'openrouter', places: 'google-places', routes: 'google-routes' },
  },
  events,
}
// The sample runs offline: serve Tamsui's "Google" photo from a local file. The other photo URL is deliberately broken to exercise the fallback tile.
const json = JSON.stringify(transcript, null, 2).replaceAll('https://lh3.googleusercontent.com/place-photos/tamsui-old-street=w640', 'assets/tamsui.svg')
writeFileSync(join(here, 'sample-transcript.json'), json)
console.log(`wrote sample-transcript.json: ${events.length} events`)
