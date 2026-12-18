import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import type { ChatEntry, ChatPage, TripView } from '@waymark/contracts'
import { localConfig } from '../config.js'
import { openDatabase, seedDemo } from '../db/index.js'
import { buildServer } from '../http/server.js'
import { JobQueue } from '../jobs/queue.js'
import { openRouterFixtureModels, openRouterRefusal, replayFetch, type ReplayStep } from '../model/fixtures.js'
import { createOpenRouterModel } from '../model/openrouter.js'
import { dadaocheng, dadaochengClarify, day3, day3Request } from '../planner/fixtures.js'
import { registerPlanner } from '../planner/handlers.js'
import { seedReviewDemo } from '../review/seed-proposal.js'
import { appendChat, listChat, maxChatEntries, maxChatText } from './index.js'

const root = '/api/v1/trips/taipei'
const people = new Map(['mia', 'alex', 'ben', 'zed'].map(id => ['t-' + id, { memberId: id, expiresAt: Date.now() + 3_600_000 }]))

function kit(t: TestContext, steps: ReplayStep[] = []) {
  const db = openDatabase(':memory:')
  seedDemo(db)
  seedReviewDemo(db)
  const sent: string[] = []
  const replay = replayFetch(...steps)
  const model = createOpenRouterModel({ fetch: (url, init) => { sent.push(String(init.body)); return replay(url, init) }, models: openRouterFixtureModels })
  const queue = new JobQueue(db)
  registerPlanner(queue, { db, services: { model } })
  const built = buildServer(db, { config: localConfig({ devSessions: true }), queue, demoSessions: people })
  t.after(async () => { await queue.stop(); await built.app.close(); db.close() })
  let n = 0
  const as = (id: string) => ({ authorization: 'Bearer t-' + id })
  const post = (who: string, payload: object) => built.app.inject({ method: 'POST', url: root + '/commands', headers: { ...as(who), 'idempotency-key': 'k' + ++n }, payload })
  const get = (who: string, path: string) => built.app.inject({ url: root + path, headers: as(who) })
  const chat = async (who = 'mia', query = '') => (await get(who, '/chat' + query)).json<ChatPage>()
  async function ask(who: string, payload: object) {
    const response = await post(who, payload)
    assert.equal(response.statusCode, 202, response.body)
    await queue.drain()
    return response.json<{ jobId: string }>().jobId
  }
  return { db, queue, app: built.app, as, post, get, chat, ask, sent }
}

const base = { planVersion: 1, memoryRevision: 4 }
const kinds = (entries: ChatEntry[]) => entries.map(entry => entry.kind + (entry.kind === 'status' ? ':' + entry.state : ''))

test('the chat records a question, its options, the pick and the proposal for every member, and the view says how far it has got', async t => {
  const api = kit(t, [dadaochengClarify, dadaocheng])
  assert.deepEqual(await api.chat(), { entries: [], hasMore: false, revision: 0 })
  assert.equal((await api.get('mia', '')).json<TripView>().chatRevision, 0)

  const context = { date: '2026-11-21', window: { start: '2026-11-21T13:15:00+08:00', end: '2026-11-21T17:30:00+08:00' } }
  const asked = await api.ask('alex', { kind: 'plan', base, request: { kind: 'revise', instruction: 'Something for Day 2 afternoon', context } })
  const first = await api.chat('mia')
  assert.deepEqual(kinds(first.entries), ['message', 'status:working', 'clarify'])
  const [message, working, clarify] = first.entries
  assert.deepEqual([message.id, working.id, clarify.id], ['1', '2', '3'])
  assert.ok(message.kind === 'message' && message.memberId === 'alex' && message.text === 'Something for Day 2 afternoon' && message.jobId === asked)
  assert.deepEqual(message.kind === 'message' && message.context, context)
  // The steps are the ones the app shows while it works.
  assert.deepEqual(working.kind === 'status' && working.state === 'working' && working.steps,
    ['Read 6 messages', 'Match 9 places', 'Plan Day 2', 'Check hours & travel time'])
  assert.ok(clarify.kind === 'clarify' && clarify.jobId === asked && clarify.question === 'How should we spend Day 2 afternoon?')
  assert.deepEqual(clarify.kind === 'clarify' && clarify.options?.map(option => option.id), ['wharf', 'dadaocheng', 'rest'])
  assert.ok(first.entries.every(entry => Date.parse(entry.at) > 0))
  assert.equal(first.revision, 3)
  assert.equal((await api.get('ben', '')).json<TripView>().chatRevision, 3, 'the poll reads this number')

  // Another member picks an option: the pick, a new progress line and the proposal follow, in order, for everyone.
  const picked = await api.ask('ben', { kind: 'answer', jobId: asked, optionId: 'dadaocheng' })
  const page = await api.chat('alex')
  assert.deepEqual(kinds(page.entries), ['message', 'status:working', 'clarify', 'pick', 'status:working', 'proposal'])
  const pick = page.entries[3]
  assert.ok(pick.kind === 'pick' && pick.memberId === 'ben' && pick.answers === asked && pick.jobId === picked && pick.optionId === 'dadaocheng')
  assert.equal(pick.kind === 'pick' && pick.label, 'Dadaocheng · Old-town stroll')
  const proposal = page.entries[5]
  assert.ok(proposal.kind === 'proposal' && proposal.jobId === picked)
  assert.equal((await api.get('ben', '/proposals/' + (proposal.kind === 'proposal' && proposal.proposalId))).statusCode, 200)
  assert.equal(page.revision, 6)

  // A typed answer is a message that says which question it answers.
  const typed = await api.post('mia', { kind: 'answer', jobId: asked, text: 'Something quiet' })
  assert.equal(typed.statusCode, 202)
  const last = (await api.chat()).entries.at(-2)!
  assert.ok(last.kind === 'message' && last.answers === asked && last.text === 'Something quiet' && last.memberId === 'mia')
  // A retried request (same key) writes nothing twice; a refused one writes nothing at all.
  const before = (await api.chat()).revision
  const refused = await api.post('mia', { kind: 'answer', jobId: asked, optionId: 'nope' })
  assert.equal(refused.statusCode, 422)
  assert.equal((await api.chat()).revision, before)
})

test('a saved-poll pick is a pick entry and a draft with no instruction reads as a request for the whole trip', async t => {
  const api = kit(t, [dadaocheng, dadaocheng])
  await api.ask('alex', { kind: 'plan', base, request: { kind: 'revise', instruction: 'Switch it', context: {
    date: '2026-11-21', selectedOption: { summaryId: 'sum2', pollId: 'poll2', optionId: 'dadaocheng' } } } })
  await api.ask('mia', { kind: 'plan', base, request: { kind: 'draft' }, replacesProposalId: undefined })
  const { entries } = await api.chat()
  assert.deepEqual(kinds(entries), ['pick', 'status:working', 'proposal', 'message', 'status:working', 'proposal'])
  const pick = entries[0]
  assert.ok(pick.kind === 'pick' && pick.optionId === 'dadaocheng' && pick.label === 'Dadaocheng · Old-town stroll' && pick.context?.selectedOption?.pollId === 'poll2')
  const draft = entries[3]
  assert.ok(draft.kind === 'message' && draft.text === 'Plan the whole trip.')
  assert.deepEqual(entries[4].kind === 'status' && entries[4].state === 'working' && entries[4].steps[2], 'Build 3-day plan')
})

test('a job that fails or is cancelled says so in the chat, and manual changes stay out of it', async t => {
  const api = kit(t, [openRouterRefusal])
  const failed = await api.ask('alex', { kind: 'plan', base, request: day3Request.request })
  const { entries } = await api.chat()
  assert.deepEqual(kinds(entries), ['message', 'status:working', 'status:failed'])
  const status = entries[2]
  assert.ok(status.kind === 'status' && status.state === 'failed' && status.jobId === failed)
  assert.equal(status.kind === 'status' && status.state === 'failed' && status.error.code, 'UPSTREAM_UNAVAILABLE')

  // Cancelled: queue a job, then cancel everything the trip has queued (what archiving does).
  const queued = await api.post('mia', { kind: 'plan', base, request: day3Request.request })
  assert.equal(queued.statusCode, 202)
  api.queue.cancelTrip('taipei')
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(kinds((await api.chat()).entries).slice(-3), ['message', 'status:working', 'status:cancelled'])

  const before = (await api.chat()).revision
  const manual = await api.post('mia', { kind: 'plan', base, request: { kind: 'manual', changes: [{ kind: 'remove_stop', stopId: 'sLunch' }] } })
  assert.equal(manual.statusCode, 202)
  assert.equal((await api.chat()).revision, before)
})

test('only members read the chat, pages run newest last, and bad queries are refused', async t => {
  const api = kit(t)
  for (let i = 1; i <= 7; i++) appendChat(api.db, 'taipei', { kind: 'clarify', jobId: 'j' + i, question: 'Question ' + i })
  assert.equal((await api.get('zed', '/chat')).statusCode, 403)
  assert.equal((await api.app.inject({ url: root + '/chat' })).statusCode, 401)
  assert.equal((await api.app.inject({ url: '/api/v1/trips/nope/chat', headers: api.as('mia') })).statusCode, 404)

  const newest = await api.chat('mia', '?limit=3')
  assert.deepEqual(newest.entries.map(entry => entry.id), ['5', '6', '7'])
  assert.equal(newest.hasMore, true)
  const older = await api.chat('mia', '?limit=3&before=5')
  assert.deepEqual(older.entries.map(entry => entry.id), ['2', '3', '4'])
  assert.equal(older.hasMore, true)
  const oldest = await api.chat('mia', '?limit=3&before=2')
  assert.deepEqual(oldest.entries.map(entry => entry.id), ['1'])
  assert.equal(oldest.hasMore, false)
  assert.equal(oldest.revision, 7)
  assert.equal((await api.chat('mia')).entries.length, 7, 'the default page is 50')
  for (const query of ['?before=abc', '?before=0', '?limit=0', '?limit=-1', '?limit=x', '?before=1&before=2']) {
    assert.equal((await api.get('mia', '/chat' + query)).statusCode, 422, query)
  }
  assert.equal((await api.chat('mia', '?limit=1000')).entries.length, 7, 'a large limit is capped, not refused')
})

test('stored text is cut to a cap, old entries are dropped past the limit, and nothing is added for a trip that does not exist', async t => {
  const api = kit(t)
  appendChat(api.db, 'taipei', { kind: 'message', memberId: 'mia', jobId: 'j', text: 'x'.repeat(maxChatText + 500) })
  appendChat(api.db, 'taipei', { kind: 'clarify', jobId: 'j', question: 'q'.repeat(5000),
    options: Array.from({ length: 12 }, (_, index) => ({ id: 'o' + index, label: 'l'.repeat(900), sourceIds: [] })) })
  appendChat(api.db, 'taipei', { kind: 'status', jobId: 'j', state: 'failed', error: { code: 'X', message: 'm'.repeat(5000) } })
  const [message, clarify, failed] = listChat(api.db, 'taipei').entries
  assert.equal(message.kind === 'message' && message.text.length, maxChatText)
  assert.equal(clarify.kind === 'clarify' && clarify.question.length, maxChatText)
  assert.equal(clarify.kind === 'clarify' && clarify.options!.length, 8)
  assert.equal(clarify.kind === 'clarify' && clarify.options![0].label.length, 200)
  assert.equal(failed.kind === 'status' && failed.state === 'failed' && failed.error.message.length, 500)

  assert.equal(appendChat(api.db, 'gone', { kind: 'status', jobId: 'j', state: 'cancelled' }), null)
  for (let i = 0; i < maxChatEntries; i++) appendChat(api.db, 'taipei', { kind: 'status', jobId: 'j', state: 'cancelled' })
  const rows = api.db.prepare(`SELECT count(*) AS n, min(seq) AS first, max(seq) AS last FROM chat_entries WHERE trip_id = 'taipei'`).get()!
  assert.deepEqual([rows.n, rows.first, rows.last], [maxChatEntries, 4, maxChatEntries + 3], 'the oldest entries went, the ids kept counting')
})

test('a day whose split lists someone who left can still be changed, by hand and by the planner', async t => {
  const api = kit(t, [day3])
  const removed = await api.post('mia', { kind: 'remove_member', memberId: 'ben' })
  assert.equal(removed.statusCode, 200, removed.body)
  // By the planner: the model is told who left, and its plan for the day passes the same check.
  const done = await api.ask('mia', day3Request)
  const result = (await api.get('mia', '/jobs/' + done)).json<{ status: string; result?: { kind: string } }>()
  assert.deepEqual([result.status, result.status === 'succeeded' && result.result?.kind], ['succeeded', 'proposal'])
  const shown = JSON.parse(api.sent[0]).messages[1].content[0].text
  assert.match(shown, /"formerMembers":\[\{"id":"ben","name":"Ben"\}\]/)
  assert.match(String(JSON.parse(api.sent[0]).messages[0].content), /formerMembers have left the trip/)
  // By hand (after the planner, because a member's own change is applied at once and moves the plan to version 2): Ben is in Day 3's second group, and the day is checked without refusing him as a stranger.
  const manual = await api.post('mia', { kind: 'plan', base, request: { kind: 'manual', changes: [{ kind: 'retime_day', date: '2026-11-22', departAt: '2026-11-22T08:45:00+08:00' }] } })
  assert.equal(manual.statusCode, 202, manual.body)
  const job = (await api.get('mia', '/jobs/' + manual.json<{ jobId: string }>().jobId)).json<{ status: string; error?: unknown }>()
  assert.equal(job.status, 'succeeded', JSON.stringify(job))
  assert.equal((await api.get('mia', '')).json<TripView>().accepted?.version, 2)
})
