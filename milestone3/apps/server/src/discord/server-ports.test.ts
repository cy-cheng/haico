import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TripView } from '@waymark/contracts'
import { saveTrip, testDatabase } from '../db/index.js'
import { setupServer } from '../http/setup.js'
import { recordEpoch } from '../memory/scope.js'
import { TripError } from '../review/service.js'
import { demoView, channelId } from './card-test-support.js'
import { discordTrips, memberFor, scopeStart, snowflakeAt } from './server-ports.js'
import { createAnnouncer } from './jobs.js'
import { claimTimeoutMs, createDiscordStore } from './store.js'

function database() {
  const db = testDatabase()
  setupServer(db)
  const view = demoView()
  view.members = [{ id: '111', name: 'Mia' }, { id: '222', name: 'Alex' }]
  saveTrip(db, view)
  return { db, view }
}

test('a Discord user is the trip member of the same ID, and only in the channel of a trip they belong to', () => {
  const { db } = database()
  const resolve = memberFor(db)
  assert.equal(resolve('111', channelId), '111')
  assert.equal(resolve('999', channelId), null, 'not a member of the trip bound to this channel')
  assert.equal(resolve('999', '700000000000009999'), '999', 'a channel with no trip has no one to turn away')
  assert.equal(resolve('mia', channelId), null, 'only Discord user IDs are members')
})

test('the start of the readable range comes from the collection epoch', async () => {
  const { db, view } = database()
  const start = scopeStart(db)
  const actor = { memberId: '111' }
  const at = (partial: Partial<TripView>): TripView => ({ ...view, ...partial })
  assert.equal(await start(actor, at({ collection: 'inactive', scope: null })), null)
  assert.equal(await start(actor, at({ collection: 'active', epoch: 1, scope: { mode: 'history' } })), null)
  assert.equal(await start(actor, at({ collection: 'active', epoch: 1, scope: { mode: 'from_message', messageId: '600000000000000042' } })), '600000000000000042')
  const startedAt = Date.parse('2026-11-18T10:00:00Z')
  recordEpoch(db, view.trip.id, 2, { mode: 'from_now' }, startedAt)
  const since = await start(actor, at({ collection: 'active', epoch: 2, scope: { mode: 'from_now' } }))
  assert.equal(since, snowflakeAt(startedAt))
  // Any message created after the epoch began has a larger ID.
  assert.ok(BigInt(snowflakeAt(startedAt + 1)) > BigInt(since!))
  assert.equal(await start(actor, at({ collection: 'active', epoch: 3, scope: { mode: 'from_now' } })), null, 'no epoch recorded: the server caps it')
})

test('whoever cannot read the channel gets 403 from every trip call, and a command asks Discord again', async () => {
  const { db, view } = database()
  let reads = 0
  let readable = true
  let clock = 0
  const calls: string[] = []
  const base = {
    async forChannel() { return view.trip }, async view() { return view }, async proposal() { return {} }, async job() { return { id: 'j', status: 'queued' } },
    async acceptedVersion() { return {} }, async onMessage() { return null },
    async run(_actor: unknown, _trip: string, command: { kind: string }, key: string, source?: unknown) { calls.push(`${command.kind}:${key}:${source ? 'source' : ''}`); return { jobId: 'j' } },
  }
  const trips = discordTrips(db, base as never, { async read() { reads++; return readable ? {} : null } }, () => clock)
  const actor = { memberId: '111' }
  await trips.view(actor, view.trip.id)
  await trips.view(actor, view.trip.id)
  await trips.job(actor, view.trip.id, 'j')
  assert.equal(reads, 1, 'a yes is remembered for a moment')
  await trips.run(actor, view.trip.id, { kind: 'summarize' } as never, '700', { id: 's' } as never)
  assert.equal(reads, 2, 'a command always asks')
  assert.deepEqual(calls, ['summarize:700:source'], 'the key and the Discord source reach the server unchanged')

  readable = false
  await assert.rejects(trips.run(actor, view.trip.id, { kind: 'pause' } as never, '701'), (error: TripError) => error.status === 403 && error.code === 'FORBIDDEN')
  assert.deepEqual(calls, ['summarize:700:source'], 'nothing was sent for someone who lost access')
  clock += 60_000
  for (const call of [() => trips.view(actor, view.trip.id), () => trips.forChannel(actor, channelId), () => trips.proposal(actor, view.trip.id, 'p'),
    () => trips.acceptedVersion(actor, view.trip.id, 1)]) {
    await assert.rejects(call(), (error: TripError) => error.status === 403)
  }
})

test('the card store keeps bindings by message, job and candidate, and a job is announced once', async () => {
  const { db } = database()
  const store = createDiscordStore(db, () => 5_000)
  const base = { channelId, tripId: 'taipei', actorId: '111' }
  await store.cards.save({ ...base, messageId: '1', kind: 'place', candidateId: 'c1' })
  await store.cards.save({ ...base, messageId: '2', kind: 'generate', jobId: 'job-9', by: '111' })
  await store.cards.save({ ...base, messageId: '3', kind: 'generate', jobId: 'job-8', by: '111', proposalId: 'p', reviewMessageId: '4' })
  assert.deepEqual((await store.cards.get({ channelId, messageId: '1' }))?.kind, 'place')
  assert.equal(await store.cards.get({ channelId: 'other', messageId: '1' }), null)
  assert.deepEqual((await store.cards.byJob('job-9')).map(card => card.messageId), ['2'])
  assert.deepEqual((await store.cards.byCandidate('taipei', 'c1')).map(card => card.messageId), ['1'])
  assert.deepEqual((await store.cards.byProposal('taipei', 'p')).map(card => card.messageId), ['3'])
  assert.deepEqual(await store.cards.byProposal('taipei', 'nope'), [])
  await store.cards.save({ ...base, messageId: '6', kind: 'summary', summaryId: 's-1' })
  assert.deepEqual((await store.cards.bySummary('taipei', 's-1')).map(card => card.messageId), ['6'])
  assert.deepEqual(await store.cards.bySummary('taipei', 's-2'), [])
  assert.deepEqual(store.openJobs(), ['job-9'], 'a #19 that already shows its proposal no longer waits')
  // Saving again replaces the binding and clears what it no longer waits on.
  await store.cards.save({ ...base, messageId: '2', kind: 'generate', jobId: 'job-9', by: '111', proposalId: 'p2', reviewMessageId: '5' })
  assert.deepEqual(store.openJobs(), [])
  assert.equal(store.claimJob('job-1'), true)
  assert.equal(store.claimJob('job-1'), false)
  store.releaseJob('job-1')
  assert.equal(store.claimJob('job-1'), true)
  // A second store over the same database (a restart) sees the same cards.
  assert.equal((await createDiscordStore(db).cards.get({ channelId, messageId: '3' }))?.kind, 'generate')
})

test('a claim that was never marked posted is taken over after the timeout, and a posted one never is', () => {
  const { db } = database()
  let clock = 1_000_000
  const store = createDiscordStore(db, () => clock)
  assert.equal(store.claimJob('job-a'), true)
  clock += claimTimeoutMs - 1
  assert.equal(store.claimJob('job-a'), false, 'a claim that is still young belongs to a live post')
  clock += 2
  assert.equal(store.claimJob('job-a'), true, 'the process that claimed it died before posting')
  assert.equal(store.claimJob('job-a'), false, 'and the takeover is a fresh claim')
  store.markPosted('job-a')
  clock += 10 * claimTimeoutMs
  assert.equal(store.claimJob('job-a'), false)
  // Marking posted works without a claim too (a job another card posts itself).
  store.markPosted('job-b')
  clock += 10 * claimTimeoutMs
  assert.equal(store.claimJob('job-b'), false)
})

test('an announcement lost between the claim and the post is posted at the next catch-up, once', async () => {
  const { db } = database()
  let clock = 1_000_000
  const store = createDiscordStore(db, () => clock)
  const posted: string[] = []
  const view = { trip: { channelId }, memory: { candidates: [{ id: 'c1', state: 'resolved', sourceIds: ['s1'] }] } }
  const announce = createAnnouncer({
    trips: { view: async () => view, job: async () => null } as never,
    cards: { onJobFinished: async () => {}, refresh: async () => {}, postSummaryCard: async () => {}, postCandidateCard: async (_a: unknown, _t: unknown, id: string) => { posted.push(id) } } as never,
    store, log: () => {},
  })
  const event = { tripId: 'taipei', jobId: 'job-1', memberId: '111', kind: 'ingest', payload: { sourceId: 's1' }, status: 'succeeded' } as const
  // The first process claimed the job and died before it posted anything.
  assert.equal(store.claimJob('job-1'), true)
  await announce(event)
  assert.deepEqual(posted, [], 'a young claim is left to the process that holds it')
  clock += claimTimeoutMs + 1
  await announce(event)
  assert.deepEqual(posted, ['c1'])
  await announce(event)
  assert.deepEqual(posted, ['c1'], 'and it is posted only once')
})

test('a request that changed one saved place redraws its card and posts no second card; a plain request still posts', async () => {
  const { db } = database()
  const store = createDiscordStore(db)
  const refreshed: string[] = []
  const posted: string[] = []
  const view = { trip: { channelId }, memory: { candidates: [{ id: 'c1', state: 'resolved', sourceIds: ['s1'] }] } }
  await store.cards.save({ kind: 'place', channelId, messageId: 'card-1', tripId: 'taipei', guildId: 'g', actorId: '111', candidateId: 'c1' } as never)
  const announce = createAnnouncer({
    trips: { view: async () => view, job: async () => null } as never,
    cards: {
      onJobFinished: async () => {}, postSummaryCard: async () => {},
      refresh: async (_actor: unknown, card: { messageId: string }) => { refreshed.push(card.messageId) },
      postCandidateCard: async (_a: unknown, _t: unknown, id: string) => { posted.push(id) },
    } as never,
    store, log: () => {},
  })
  const finished = (jobId: string, request: unknown) => ({ tripId: 'taipei', jobId, memberId: '111', kind: 'ingest', payload: { sourceId: 's1', request }, status: 'succeeded' }) as const
  await announce(finished('job-change', { places: [], targetCandidateId: 'c1' }))
  assert.deepEqual(refreshed, ['card-1'])
  assert.deepEqual(posted, [], 'the old card is the answer')
  await announce(finished('job-save', { places: [], targetCandidateId: null }))
  assert.deepEqual(posted, ['c1'], 'a request to save a place is answered under the request')
})
