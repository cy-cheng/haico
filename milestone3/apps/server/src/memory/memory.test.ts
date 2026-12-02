import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import type { Job, JobRef, Outcome, Source, TripView } from '@waymark/contracts'
import { localConfig } from '../config.js'
import { migrate, readTrip, saveTrip, testDatabase } from '../db/index.js'
import { buildServer } from '../http/server.js'
import { JobQueue } from '../jobs/queue.js'
import { openRouterFixtureModels, openRouterRefusal, openRouterTranscript, replayFetch, waveSample, type ReplayStep } from '../model/fixtures.js'
import { createOpenRouterModel } from '../model/openrouter.js'
import { createWhisperTranscription } from '../model/whisper.js'
import { createGooglePlaces } from '../places/index.js'
import { tamsuiSearch, riversideSearch, raoheId, raoheSearch, mainStationId, stationSearch } from '../places/fixtures.js'
import { applyMemoryEdit } from './edit.js'
import { createMemoryService, type MemoryAdapters } from './index.js'
import { extraction, groundPick, noMentions, summaryReply } from './fixtures.js'
import { recordEpoch, rememberPlaces } from './scope.js'
import { readAttempts, recordProviderAttempts, tripUsage, usageMigration } from '../usage/index.js'

const tripId = 'taipei'
const tokens = new Map([
  ['t-mia', { memberId: 'mia', expiresAt: Date.now() + 3_600_000 }],
  ['t-ben', { memberId: 'ben', expiresAt: Date.now() + 3_600_000 }],
])

function emptyTrip(): TripView {
  return {
    trip: { id: tripId, name: 'Taipei Fall Trip', channelId: 'ch1', timezone: 'Asia/Taipei', firstDate: '2026-11-20', lastDate: '2026-11-22', creatorId: 'mia' },
    members: [{ id: 'mia', name: 'Mia' }, { id: 'ben', name: 'Ben' }, { id: 'alex', name: 'Alex' }],
    collection: 'inactive', epoch: 0, scope: null,
    memory: { revision: 0, summaries: [], candidates: [], preferences: [], sources: [] }, accepted: null, pending: [],
  }
}

type Calls = { chat: Record<string, unknown>[]; hook?: () => void }

// Each fetch replays the steps it was given, in order, and fails the test on anything it did not expect.
function setup(t: TestContext, steps: { chat?: ReplayStep[]; places?: ReplayStep[]; audio?: ReplayStep[] }, extra: Partial<MemoryAdapters> = {}, importTimeoutMs?: number) {
  const db = testDatabase()
  saveTrip(db, emptyTrip())
  const queue = new JobQueue(db, { onError: () => {} })
  const calls: Calls = { chat: [] }
  const chat = replayFetch(...(steps.chat ?? []))
  const places = replayFetch(...(steps.places ?? []))
  const audio = replayFetch(...(steps.audio ?? []))
  const adapters: MemoryAdapters = {
    model: observe => createOpenRouterModel({
      models: openRouterFixtureModels, observe,
      fetch: (url, init) => {
        calls.chat.push(JSON.parse(String(init.body)))
        calls.hook?.()
        return chat(url, init)
      },
    }),
    places: observe => createGooglePlaces({ fetch: places, observe }),
    transcription: observe => createWhisperTranscription({ fetch: audio, model: 'fixture/whisper', observe }),
    media: async () => waveSample(),
    ...extra,
  }
  const memory = createMemoryService({ db, queue, adapters, importTimeoutMs })
  memory.register()
  const server = buildServer(db, { config: localConfig({ devSessions: true }), demoSessions: tokens, queue, memory })
  t.after(async () => {
    await queue.stop()
    await server.app.close()
    db.close()
  })
  const run = async (memberId: string, command: unknown, key: string) =>
    server.trips.run({ memberId }, tripId, command as never, key) as Promise<TripView & JobRef>
  const view = () => readTrip(db, tripId)!
  const post = (token: string, body: unknown, key: string) => server.app.inject({
    method: 'POST', url: `/api/v1/trips/${tripId}/commands`, headers: { authorization: 'Bearer ' + token, 'idempotency-key': key }, payload: body as object,
  })
  return { db, queue, memory, server, calls, run, view, post, adapters }
}

let counter = 100
function message(author: string, text: string, extra: Partial<Source> = {}, media: { kind: 'link' | 'audio' | 'image' | 'video'; url: string }[] = []) {
  const id = String(++counter)
  return { source: { id, authorId: author, text, url: `https://discord.com/channels/1/2/${id}`, at: new Date(Date.now() + 60_000).toISOString(), origin: 'discord' as const, ...extra }, media }
}

const reel = { url: 'https://www.instagram.com/reel/tamsui/', platform: 'Instagram Reel', author: '@taipei.eats', thumbnailUrl: null }
const collect = { kind: 'collect', scope: { mode: 'from_now' } }

async function importOne(ctx: ReturnType<typeof setup>, m: ReturnType<typeof message>) {
  const ref = await ctx.memory.ingestMessage(tripId, m)
  assert.ok(ref, 'the message should be queued')
  await ctx.queue.drain()
  return ref.jobId
}

test('Tamsui shared by Mia and again by Ben ends up as one candidate with two sources', async t => {
  const first = message('mia', 'Lunch at Tamsui Old Street tomorrow? ' + reel.url, { sharedPost: reel }, [{ kind: 'link', url: reel.url }])
  const second = message('ben', '我想去淡水老街')
  const third = message('mia', 'Tamsui Old Street again, so good')
  const ctx = setup(t, {
    chat: [extraction(first.source.id, 'Tamsui Old Street', 'New Taipei'), groundPick('ChIJkf3MYFilQjQRxSE-z1AbDKQ'),
      extraction(second.source.id, '淡水老街', 'New Taipei'), groundPick('ChIJkf3MYFilQjQRxSE-z1AbDKQ'), extraction(third.source.id, 'Tamsui Old Street')],
    places: [tamsuiSearch, tamsuiSearch],
  })
  assert.equal(await ctx.memory.ingestMessage(tripId, first), null, 'nothing is collected before collection is on')
  await ctx.run('mia', collect, 'collect-1')

  const job = await importOne(ctx, first)
  let view = ctx.view()
  assert.equal(view.memory.candidates.length, 1)
  assert.deepEqual(view.memory.candidates[0].place, { id: 'ChIJkf3MYFilQjQRxSE-z1AbDKQ', name: 'Tamsui Old Street', city: 'New Taipei City', address: 'Tamsui District, New Taipei, Taiwan', coordinates: { lat: 25.1689, lng: 121.4441 } })
  assert.equal(view.memory.candidates[0].state, 'resolved')
  assert.deepEqual(view.memory.sources[0].importState, { status: 'imported', jobId: job })
  assert.deepEqual(await ctx.server.trips.job({ memberId: 'mia' }, tripId, job), { id: job, status: 'succeeded', result: { kind: 'memory', revision: 1 } })

  await importOne(ctx, second)
  await importOne(ctx, third)
  view = ctx.view()
  assert.equal(view.memory.candidates.length, 1, 'the same place is not duplicated')
  assert.deepEqual(view.memory.candidates[0].sourceIds, [first.source.id, second.source.id, third.source.id])
  assert.equal(view.memory.revision, 1, 'attaching another source changes nothing a plan could use')
  // The model only saw Places results: the ground request lists exactly what Places returned.
  const ground = JSON.parse(String((ctx.calls.chat[1].messages as { content: { text: string }[] }[])[1].content[0].text))
  assert.deepEqual(ground.results.map((r: { placeId: string }) => r.placeId), ['ChIJkf3MYFilQjQRxSE-z1AbDKQ'])
  // third message matched the known candidate by name: no search and no ground call (the replay has no step for them).
  assert.equal(ctx.calls.chat.length, 5)

  const usage = tripUsage(ctx.db, tripId)
  assert.equal(usage.chat.attempts, 5)
  assert.ok(Math.abs(usage.chat.costUsd - 5 * 0.000312) < 1e-9)
  assert.equal(usage.chat.inputTokens, 5 * 210)
  assert.equal(usage.places.attempts, 2)
  assert.equal(usage.transcription.attempts, 0)
  assert.equal(readAttempts(ctx.db, tripId, { jobId: job }).length, 3)
})

test('a place with a vague name becomes needs-details and a member resolves it from the choices', async t => {
  const share = message('ben', 'Riverside café looks nice')
  // Two cafés of that name in different cities and nothing in the message or the trip to choose by: the model answers null.
  const ctx = setup(t, { chat: [extraction(share.source.id, 'Riverside café'), groundPick(null)], places: [riversideSearch] })
  await ctx.run('mia', collect, 'collect-1')
  const job = await importOne(ctx, share)
  let view = ctx.view()
  const candidate = view.memory.candidates[0]
  assert.equal(candidate.state, 'unresolved')
  assert.deepEqual(candidate.choices.map(place => place.id), ['place-riverside-newtaipei', 'place-riverside-taipei'])
  assert.deepEqual(view.memory.sources[0].importState, { status: 'needs_details', jobId: job })
  assert.equal(ctx.calls.chat.length, 2, 'identically named results go to the model, which may pick one by context or leave it open')

  await assert.rejects(ctx.run('ben', { kind: 'edit_memory', memoryRevision: 1, edit: { kind: 'resolve', candidateId: candidate.id, placeId: 'made-up' } }, 'bad'),
    { status: 422, code: 'INVALID_INPUT' })
  await assert.rejects(ctx.run('ben', { kind: 'edit_memory', memoryRevision: 0, edit: { kind: 'resolve', candidateId: candidate.id, placeId: 'place-riverside-newtaipei' } }, 'old'),
    { status: 409, code: 'STALE_BASE' })
  view = await ctx.run('ben', { kind: 'edit_memory', memoryRevision: 1, edit: { kind: 'resolve', candidateId: candidate.id, placeId: 'place-riverside-newtaipei' } }, 'resolve')
  assert.equal(view.memory.candidates[0].id, candidate.id)
  assert.equal(view.memory.candidates[0].state, 'resolved')
  assert.equal(view.memory.candidates[0].place?.id, 'place-riverside-newtaipei')
  assert.deepEqual(view.memory.candidates[0].sourceIds, [share.source.id])
  assert.equal(view.memory.sources[0].importState?.status, 'imported')
  assert.equal(view.memory.revision, 2)
})

test('a failed import can be retried once, and only while it is failed', async t => {
  const share = message('ben', 'Riverside café looks nice')
  const ctx = setup(t, { chat: [openRouterRefusal, extraction(share.source.id, 'Tamsui Old Street'), groundPick('ChIJkf3MYFilQjQRxSE-z1AbDKQ')], places: [tamsuiSearch] })
  await ctx.run('mia', collect, 'collect-1')
  const first = await importOne(ctx, share)
  assert.deepEqual((await ctx.server.trips.job({ memberId: 'mia' }, tripId, first)), {
    id: first, status: 'failed', error: { code: 'UPSTREAM_UNAVAILABLE', message: 'The AI service could not finish (refused). Try again.' },
  })
  const state = ctx.view().memory.sources[0].importState
  assert.deepEqual(state, { status: 'failed', jobId: first, reason: 'The AI service could not finish (refused). Try again.' })
  assert.equal(ctx.view().memory.candidates.length, 0, 'a failed import writes nothing')

  const missing = await ctx.post('t-mia', { kind: 'retry_import', sourceId: 'nope' }, 'r0')
  assert.equal(missing.statusCode, 404)
  const retry = await ctx.post('t-mia', { kind: 'retry_import', sourceId: share.source.id }, 'r1')
  assert.equal(retry.statusCode, 202)
  const { jobId } = retry.json<JobRef>()
  const again = await ctx.post('t-ben', { kind: 'retry_import', sourceId: share.source.id }, 'r2')
  assert.equal(again.statusCode, 409, 'one retry per source at a time')
  assert.equal(again.json().error.code, 'IMPORT_NOT_RETRYABLE')
  assert.equal((await ctx.post('t-mia', { kind: 'retry_import', sourceId: share.source.id }, 'r1')).json().jobId, jobId, 'the same key returns the same job')
  await ctx.queue.drain()
  const job = await ctx.server.trips.job({ memberId: 'mia' }, tripId, jobId) as Extract<Job, { status: 'succeeded' }>
  assert.deepEqual(job.result, { kind: 'memory', revision: 1 })
  assert.deepEqual(ctx.view().memory.sources[0].importState, { status: 'imported', jobId })
  const done = await ctx.post('t-mia', { kind: 'retry_import', sourceId: share.source.id }, 'r3')
  assert.equal(done.statusCode, 409)
  assert.equal(done.json().error.code, 'IMPORT_NOT_RETRYABLE')
  const usage = tripUsage(ctx.db, tripId)
  assert.equal(usage.chat.attempts, 3)
  assert.equal(usage.chat.failedAttempts, 1)
})

test('an import interrupted by a restart is failed with a reason and Re-analyze works again', async t => {
  const share = message('ben', 'Tamsui Old Street tomorrow')
  const ctx = setup(t, { chat: [extraction(share.source.id, 'Tamsui Old Street'), groundPick('ChIJkf3MYFilQjQRxSE-z1AbDKQ')], places: [tamsuiSearch] })
  await ctx.run('mia', collect, 'c1')
  const ref = await ctx.memory.ingestMessage(tripId, share)
  assert.ok(ref)
  // The process died while the worker held the job: both the job and the source say "running" and nothing will finish them.
  ctx.db.prepare(`UPDATE job_queue SET status = 'running', attempt = 1 WHERE id = ?`).run(ref.jobId)
  const view = ctx.view()
  view.memory.sources[0].importState = { status: 'running', jobId: ref.jobId }
  saveTrip(ctx.db, view)
  assert.deepEqual(ctx.queue.recover(), { requeued: 0, failed: 1 })
  assert.deepEqual(ctx.view().memory.sources[0].importState, {
    status: 'failed', jobId: ref.jobId, reason: 'The server restarted while this message was being read. Try again.',
  })
  const retry = await ctx.post('t-mia', { kind: 'retry_import', sourceId: share.source.id }, 'r1')
  assert.equal(retry.statusCode, 202)
  await ctx.queue.drain()
  assert.equal(ctx.view().memory.sources[0].importState?.status, 'imported')
})

test('an import that times out is failed with a reason and can be re-analyzed', async t => {
  const share = message('ben', 'Tamsui Old Street tomorrow')
  const hung = { generate: () => new Promise<never>(() => {}) }
  const ctx = setup(t, {}, { model: () => hung as never }, 25)
  await ctx.run('mia', collect, 'c1')
  const ref = await ctx.memory.ingestMessage(tripId, share)
  assert.ok(ref)
  await ctx.queue.drain()
  assert.equal(ctx.queue.get(tripId, ref.jobId)?.status, 'failed')
  assert.deepEqual(ctx.view().memory.sources[0].importState, { status: 'failed', jobId: ref.jobId, reason: 'Reading this message took too long. Try again.' })
  assert.equal((await ctx.post('t-mia', { kind: 'retry_import', sourceId: share.source.id }, 'r1')).statusCode, 202)
})

test('Re-analyze also takes over a "running" import whose job no longer exists, but not one that is still live', async t => {
  const share = message('ben', 'Tamsui Old Street tomorrow')
  const ctx = setup(t, { chat: [extraction(share.source.id, 'Tamsui Old Street'), groundPick('ChIJkf3MYFilQjQRxSE-z1AbDKQ')], places: [tamsuiSearch] })
  await ctx.run('mia', collect, 'c1')
  const ref = await ctx.memory.ingestMessage(tripId, share)
  assert.ok(ref)
  const view = ctx.view()
  view.memory.sources[0].importState = { status: 'running', jobId: ref.jobId }
  saveTrip(ctx.db, view)
  const live = await ctx.post('t-mia', { kind: 'retry_import', sourceId: share.source.id }, 'r1')
  assert.equal(live.statusCode, 409, 'the ingest job is still queued')
  ctx.db.prepare(`UPDATE job_queue SET status = 'failed', error = '{"code":"INTERNAL","message":"x"}' WHERE id = ?`).run(ref.jobId)
  const retry = await ctx.post('t-mia', { kind: 'retry_import', sourceId: share.source.id }, 'r2')
  assert.equal(retry.statusCode, 202)
  await ctx.queue.drain()
  assert.equal(ctx.view().memory.sources[0].importState?.status, 'imported')
})

test('an answer that arrives after the epoch moved on is discarded', async t => {
  const share = message('mia', 'Tamsui Old Street tomorrow')
  const ctx = setup(t, { chat: [extraction(share.source.id, 'Tamsui Old Street'), groundPick('ChIJkf3MYFilQjQRxSE-z1AbDKQ')], places: [tamsuiSearch] })
  await ctx.run('mia', collect, 'collect-1')
  // Collection restarts under the running job without going through pause, so only the epoch check can stop the write.
  ctx.calls.hook = () => {
    ctx.calls.hook = undefined
    const view = ctx.view()
    view.epoch += 1
    saveTrip(ctx.db, view)
    recordEpoch(ctx.db, tripId, view.epoch, { mode: 'from_now' }, Date.now())
  }
  const job = await importOne(ctx, share)
  const view = ctx.view()
  assert.deepEqual(view.memory.candidates, [])
  assert.equal(view.memory.revision, 0)
  assert.deepEqual(view.memory.sources[0].importState, { status: 'cancelled', jobId: job })
  assert.deepEqual(ctx.queue.get(tripId, job), { id: job, status: 'cancelled' })
})

test('pause cancels queued and running imports and stops ingestion, and resume starts a new epoch', async t => {
  const running = message('mia', 'Tamsui Old Street tomorrow')
  const queued = message('ben', 'Riverside café too')
  const ctx = setup(t, { chat: [extraction(running.source.id, 'Tamsui Old Street')], places: [tamsuiSearch] })
  assert.equal((await ctx.run('mia', collect, 'c1')).epoch, 1)
  assert.equal((await ctx.run('mia', collect, 'c1-again')).epoch, 1, 'the same scope while active changes nothing')

  const first = await ctx.memory.ingestMessage(tripId, running)
  const second = await ctx.memory.ingestMessage(tripId, queued)
  assert.ok(first && second)
  assert.equal((await ctx.memory.ingestMessage(tripId, running))?.jobId, first.jobId, 'a repeated delivery returns the same job')
  // Pause while the first job is waiting on the model.
  ctx.calls.hook = () => {
    ctx.calls.hook = undefined
    void ctx.run('mia', { kind: 'pause' }, 'pause-1')
  }
  await ctx.queue.drain()
  const view = ctx.view()
  assert.equal(view.collection, 'paused')
  assert.deepEqual(view.memory.candidates, [])
  assert.deepEqual(view.memory.sources.map(source => source.importState?.status), ['cancelled', 'cancelled'])
  assert.deepEqual(ctx.queue.get(tripId, first.jobId), { id: first.jobId, status: 'cancelled' })
  assert.deepEqual(ctx.queue.get(tripId, second.jobId), { id: second.jobId, status: 'cancelled' })
  assert.equal(await ctx.memory.ingestMessage(tripId, message('mia', 'Another place')), null, 'nothing is collected while paused')

  const resumed = await ctx.run('mia', { kind: 'collect', scope: { mode: 'history' } }, 'c2')
  assert.equal(resumed.epoch, 2)
  assert.deepEqual(resumed.scope, { mode: 'history' })
  // Cancelled sources become retryable again once collection is back.
  assert.equal((await ctx.post('t-mia', { kind: 'retry_import', sourceId: queued.source.id }, 'r1')).statusCode, 202)
})

test('only messages inside the authorised range are collected', async t => {
  const ctx = setup(t, { chat: [] })
  await ctx.run('mia', { kind: 'collect', scope: { mode: 'from_now' } }, 'c1')
  assert.equal(await ctx.memory.ingestMessage(tripId, message('mia', 'Old news about Nara', { at: '2020-01-01T00:00:00Z' })), null)
  await ctx.run('mia', { kind: 'pause' }, 'p1')
  await ctx.run('mia', { kind: 'collect', scope: { mode: 'from_message', messageId: '200' } }, 'c2')
  assert.equal(await ctx.memory.ingestMessage(tripId, { ...message('mia', 'before'), source: { ...message('mia', 'before').source, id: '199', at: '2020-01-01T00:00:00Z' } }), null)
  const after = { ...message('mia', 'after'), source: { ...message('mia', 'after').source, id: '201', at: '2020-01-01T00:00:00Z' } }
  assert.ok(await ctx.memory.ingestMessage(tripId, after), 'a message after the anchor is in range even if its clock is old')
  const history = await ctx.run('mia', { kind: 'collect', scope: { mode: 'history' } }, 'c3')
  assert.equal(history.epoch, 3, 'a new scope while active starts a new epoch')
  assert.equal(history.memory.sources[0].importState?.status, 'cancelled')
})

test('audio is transcribed and the transcript, not the audio, goes to the extraction model', async t => {
  const voice = message('ben', '', {}, [{ kind: 'audio', url: 'https://cdn.discordapp.com/voice.wav' }])
  const ctx = setup(t, { chat: [extraction(voice.source.id, 'Tamsui Old Street'), groundPick('ChIJkf3MYFilQjQRxSE-z1AbDKQ')], places: [tamsuiSearch], audio: [openRouterTranscript] })
  await ctx.run('mia', collect, 'c1')
  await importOne(ctx, voice)
  const prompt = JSON.stringify(ctx.calls.chat[0])
  assert.ok(prompt.includes('Audio transcript: 我們去淡水老街吃午餐吧。'))
  assert.equal(ctx.view().memory.candidates[0].place?.id, 'ChIJkf3MYFilQjQRxSE-z1AbDKQ')
  const usage = tripUsage(ctx.db, tripId)
  assert.equal(usage.transcription.audioSeconds, 2)
  assert.equal(usage.transcription.costUsd, 0.000508)
})

test('a link-only share that names no place leaves a needs-details candidate; chatter leaves no trace', async t => {
  const link = message('mia', reel.url, { sharedPost: reel }, [{ kind: 'link', url: reel.url }])
  const chatter = message('ben', 'ok sounds good see you there')
  const ctx = setup(t, { chat: [noMentions()] })
  await ctx.run('mia', collect, 'c1')
  await importOne(ctx, link)
  await importOne(ctx, chatter)
  const view = ctx.view()
  assert.equal(view.memory.candidates.length, 1)
  assert.equal(view.memory.candidates[0].state, 'unresolved')
  assert.equal(view.memory.sources.find(s => s.id === link.source.id)?.importState?.status, 'needs_details')
  assert.equal(view.memory.sources.find(s => s.id === chatter.source.id)?.importState, undefined)
  assert.equal(ctx.calls.chat.length, 1, 'a bare link does not cost a model call')
})

test('the summary input carries the votes on a place that was made from a shared link, tied to the message that shared it', async t => {
  const share = message('mia', 'Day 2 lunch idea? ' + reel.url, { sharedPost: reel, at: new Date(Date.now() - 120_000).toISOString() }, [{ kind: 'link', url: reel.url }])
  const ctx = setup(t, {
    chat: [extraction(share.source.id, 'Tamsui Old Street', 'New Taipei'), groundPick('ChIJkf3MYFilQjQRxSE-z1AbDKQ'),
      summaryReply({ notes: [{ state: 'decided', text: 'Ben and Alex voted for Tamsui Old Street (Must go, Want to).', sourceIds: [share.source.id] }], poll: null })],
    places: [tamsuiSearch],
  })
  await ctx.run('mia', { kind: 'collect', scope: { mode: 'history' } }, 'c1')
  await importOne(ctx, share)
  const candidate = ctx.view().memory.candidates[0]
  assert.equal(candidate.state, 'resolved')
  await ctx.run('ben', { kind: 'edit_memory', memoryRevision: 1, edit: { kind: 'vote', candidateId: candidate.id, value: 'heart' } }, 'v1')
  await ctx.run('alex', { kind: 'edit_memory', memoryRevision: 1, edit: { kind: 'vote', candidateId: candidate.id, value: 'check' } }, 'v2')
  const { jobId } = await ctx.run('mia', { kind: 'summarize', range: { mode: 'all_earlier' } }, 's1')
  await ctx.queue.drain()
  assert.equal((await ctx.server.trips.job({ memberId: 'mia' }, tripId, jobId)).status, 'succeeded')
  const body = ctx.calls.chat.at(-1)!
  const sent = JSON.stringify(body.messages)
  assert.match(sent, new RegExp(`- Tamsui Old Street \\(from \\[${share.source.id}\\]; must go: Ben; want to: Alex\\)`))
  assert.match(sent, /Votes are signals from the group/)
})

test('a summary lists decided and undecided notes with sources and a direction poll, and repairs unknown source IDs', async t => {
  const past = { at: new Date(Date.now() - 60_000).toISOString() }
  const a = message('alex', 'After lunch we have 13:15-17:30 free. Bopiliao Historic Block and Dadaocheng?', past)
  const b = message('ben', 'Or Fisherman\'s Wharf, or leave it free', past)
  const bad = summaryReply({ notes: [{ state: 'undecided', text: 'Afternoon is open.', sourceIds: ['ghost'] }], poll: null })
  const good = summaryReply({
    notes: [{ state: 'decided', text: 'Lunch at Tamsui.', sourceIds: [a.source.id] }, { state: 'undecided', text: 'Afternoon is open.', sourceIds: [a.source.id, b.source.id] }],
    poll: { question: 'How should we spend the afternoon?', options: [{ label: 'Dadaocheng' }, { label: 'Fisherman\'s Wharf' }, { label: 'Keep time free' }] },
  })
  const ctx = setup(t, { chat: [noMentions(), noMentions(), bad, good] })
  await ctx.run('mia', { kind: 'collect', scope: { mode: 'history' } }, 'c1')
  await importOne(ctx, a)
  await importOne(ctx, b)
  const { jobId } = await ctx.run('mia', { kind: 'summarize', range: { mode: 'from_here', messageId: a.source.id } }, 's1')
  await ctx.queue.drain()
  const job = await ctx.server.trips.job({ memberId: 'mia' }, tripId, jobId) as Extract<Job, { status: 'succeeded' }>
  assert.equal(job.status, 'succeeded', JSON.stringify(job))
  const outcome = job.result as Extract<Outcome, { kind: 'summary' }>
  const view = ctx.view()
  assert.equal(view.memory.summaries.length, 1)
  const summary = view.memory.summaries[0]
  assert.equal(summary.id, outcome.summaryId)
  assert.deepEqual(outcome.sourceIds, [a.source.id, b.source.id])
  assert.equal(summary.messageCount, 2)
  assert.deepEqual(summary.range, { mode: 'from_here', messageId: a.source.id })
  assert.deepEqual(summary.notes.map(note => note.state), ['decided', 'undecided'])
  assert.deepEqual(summary.poll?.options.map(option => [option.id, option.voterIds]), [['dadaocheng', []], ['fisherman-s-wharf', []], ['keep-time-free', []]])
  assert.equal(view.memory.revision, 0, 'a summary does not change what a plan could use')
  assert.equal(ctx.calls.chat.length, 4, 'one repair call after the unknown source ID')
  // A direction vote is recorded without moving the revision.
  const voted = await ctx.run('ben', { kind: 'edit_memory', memoryRevision: 0, edit: { kind: 'vote_option', summaryId: summary.id, pollId: summary.poll!.id, optionId: 'dadaocheng' } }, 'v1')
  assert.deepEqual(voted.memory.summaries[0].poll?.options[0].voterIds, ['ben'])
  assert.equal(voted.memory.revision, 0)
  // A summary range that selects nothing fails the job with a readable reason.
  const empty = await ctx.run('mia', { kind: 'summarize', range: { mode: 'from_here', messageId: '99999999' } }, 's2')
  await ctx.queue.drain()
  assert.equal((await ctx.server.trips.job({ memberId: 'mia' }, tripId, empty.jobId)).status, 'failed')
})

test('votes and personal notes keep the revision, planning edits raise it', () => {
  const db = testDatabase()
  saveTrip(db, emptyTrip())
  const view = emptyTrip()
  view.memory.candidates.push({ id: 'c', label: 'Memorial', state: 'resolved', place: { id: 'p', name: 'Memorial', coordinates: null }, choices: [], sourceIds: [], votes: [] })
  view.memory.summaries.push({ id: 's', range: { mode: 'all_earlier' }, firstAt: '2026-11-19T00:00:00Z', lastAt: '2026-11-19T00:00:00Z', messageCount: 1,
    notes: [{ id: 'n', state: 'undecided', text: 'Open', sourceIds: [] }], poll: null })
  applyMemoryEdit(db, view, 'mia', 0, { kind: 'vote', candidateId: 'c', value: 'heart' })
  applyMemoryEdit(db, view, 'mia', 0, { kind: 'set_candidate_note', candidateId: 'c', text: 'Go early' })
  assert.equal(view.memory.revision, 0)
  applyMemoryEdit(db, view, 'mia', 0, { kind: 'edit_note', summaryId: 's', noteId: 'n', text: 'Decided: Dadaocheng' })
  assert.equal(view.memory.revision, 1)
  applyMemoryEdit(db, view, 'mia', 1, { kind: 'preference', preferenceId: 'pref', text: 'Less walking', confirmed: true })
  assert.equal(view.memory.revision, 2)
  assert.throws(() => applyMemoryEdit(db, view, 'ben', 2, { kind: 'preference', preferenceId: 'pref', text: 'More walking', confirmed: true }), { status: 403 })
  applyMemoryEdit(db, view, 'mia', 2, { kind: 'exclude', candidateId: 'c' })
  assert.equal(view.memory.candidates[0].state, 'excluded')
  assert.equal(view.memory.revision, 3)
  applyMemoryEdit(db, view, 'mia', 3, { kind: 'exclude', candidateId: 'c' })
  assert.equal(view.memory.revision, 3, 'a repeated edit changes nothing')
  db.close()
})

test('provider attempts are stored one per call and summed per trip, with unknown cost kept apart', t => {
  const db = testDatabase()
  t.after(() => db.close())
  migrate(db, [usageMigration])
  const record = recordProviderAttempts(db)(tripId, 'job-1')
  record({ provider: 'openrouter', operation: 'extract', requestedModel: 'a/b', model: 'a/b-1', httpStatus: 200, status: 'ok', durationMs: 5,
    usage: { inputTokens: 100, outputTokens: 20, cachedInputTokens: 10, costUsd: 0.001 } })
  record({ provider: 'openrouter', operation: 'ground', requestedModel: 'a/b', httpStatus: 200, status: 'ok', durationMs: 5, usage: { inputTokens: 50, outputTokens: 5 } })
  record({ provider: 'openrouter', operation: 'extract', requestedModel: 'a/b', httpStatus: 429, status: 'failed', reason: 'http', durationMs: 2 })
  record({ provider: 'whisper', operation: 'transcribe', requestedModel: 'w', sourceId: 'm1', httpStatus: 200, status: 'ok', durationMs: 9, usage: { audioSeconds: 7, costUsd: 0.002 } })
  record({ provider: 'google_places', operation: 'search', status: 'ok', durationMs: 3, httpStatus: 200 })
  record({ provider: 'google_routes', operation: 'compute', status: 'ok', durationMs: 4, httpStatus: 200 })
  record({ provider: 'google_routes', operation: 'compute', status: 'failed', reason: 'http', durationMs: 4, httpStatus: 503 })
  recordProviderAttempts(db)('other-trip')({ provider: 'openrouter', operation: 'extract', requestedModel: 'a/b', status: 'ok', durationMs: 1, usage: { costUsd: 9 } })
  const usage = tripUsage(db, tripId)
  assert.deepEqual(usage.chat, { attempts: 3, failedAttempts: 1, inputTokens: 150, outputTokens: 25, cachedInputTokens: 10, cacheWriteInputTokens: 0, audioSeconds: 0, costUsd: 0.001, costUnknownAttempts: 1 })
  assert.equal(usage.transcription.audioSeconds, 7)
  assert.equal(usage.places.attempts, 1)
  assert.deepEqual([usage.routes.attempts, usage.routes.failedAttempts], [2, 1])
  assert.equal(readAttempts(db, tripId, { provider: 'openrouter' })[2].status, 'failed')
})

test('place search checks membership, caches results for resolve, and is off without a Places adapter', async t => {
  const ctx = setup(t, { places: [riversideSearch] })
  const get = (token: string, q: string) => ctx.server.app.inject({ url: `/api/v1/trips/${tripId}/places/search?q=${encodeURIComponent(q)}`, headers: { authorization: 'Bearer ' + token } })
  const found = await get('t-mia', 'Riverside café')
  assert.equal(found.statusCode, 200)
  assert.equal(found.json().length, 2)
  assert.deepEqual((await get('t-mia', '  ')).json(), [])
  const outsider = buildServer(ctx.db, { config: localConfig({ devSessions: true }), demoSessions: new Map([['t-zed', { memberId: 'zed', expiresAt: Date.now() + 1000 }]]), memory: ctx.memory })
  assert.equal((await outsider.app.inject({ url: `/api/v1/trips/${tripId}/places/search?q=x`, headers: { authorization: 'Bearer t-zed' } })).statusCode, 403)
  await outsider.app.close()
  // A place the client picked from a search can be added without a candidate to resolve.
  const added = await ctx.run('ben', { kind: 'edit_memory', memoryRevision: 0, edit: { kind: 'add_place', label: 'Riverside café', placeId: 'place-riverside-newtaipei' } }, 'add')
  assert.equal(added.memory.candidates[0].state, 'resolved')
  assert.equal(added.memory.revision, 1)
  assert.equal(tripUsage(ctx.db, tripId).places.attempts, 1)

})

test('without credentials the import commands stay unsupported', async t => {
  const db = testDatabase()
  saveTrip(db, emptyTrip())
  const queue = new JobQueue(db)
  const memory = createMemoryService({ db, queue, adapters: {} })
  memory.register()
  const server = buildServer(db, { config: localConfig({ devSessions: true }), demoSessions: tokens, queue, memory })
  t.after(async () => { await server.app.close(); db.close() })
  const headers = { authorization: 'Bearer t-mia' }
  const retry = await server.app.inject({ method: 'POST', url: `/api/v1/trips/${tripId}/commands`, headers: { ...headers, 'idempotency-key': 'k1' }, payload: { kind: 'retry_import', sourceId: 'x' } })
  assert.equal(retry.statusCode, 422)
  assert.equal(retry.json().error.code, 'UNSUPPORTED_COMMAND')
  const summarize = await server.app.inject({ method: 'POST', url: `/api/v1/trips/${tripId}/commands`, headers: { ...headers, 'idempotency-key': 'k2' }, payload: { kind: 'summarize', range: { mode: 'all_earlier' } } })
  assert.equal(summarize.json().error.code, 'UNSUPPORTED_COMMAND')
  const search = await server.app.inject({ url: `/api/v1/trips/${tripId}/places/search?q=x`, headers })
  assert.equal(search.json().error.code, 'UNSUPPORTED_COMMAND')
  assert.equal(await memory.ingestMessage(tripId, message('mia', 'Tamsui')), null)
  const start = await server.app.inject({ method: 'POST', url: `/api/v1/trips/${tripId}/commands`, headers: { ...headers, 'idempotency-key': 'k3' }, payload: collect })
  assert.equal(start.statusCode, 200, 'collect itself needs no credentials')
})

test('an imported place gets its category from Google types, so the app does not show it as a generic Place', async t => {
  const m = message('mia', 'Raohe Night Market on Friday?')
  const ctx = setup(t, { chat: [extraction(m.source.id, 'Raohe Night Market', 'Taipei City'), groundPick(raoheId)], places: [raoheSearch] })
  await ctx.run('mia', collect, 'collect-1')
  await importOne(ctx, m)
  const [candidate] = ctx.view().memory.candidates
  assert.equal(candidate.state, 'resolved')
  assert.deepEqual(candidate.tags, ['Food'])
  assert.equal(candidate.place?.primaryType, 'market')
})

test('adding, matching and resolving a place set its category tag, and tags that are already there stay', async t => {
  const ctx = setup(t, { places: [raoheSearch, stationSearch] })
  const get = async (q: string) => (await ctx.server.app.inject({
    url: `/api/v1/trips/${tripId}/places/search?q=${encodeURIComponent(q)}`, headers: { authorization: 'Bearer t-mia' },
  })).json<{ id: string }[]>()
  assert.equal((await get('Raohe Night Market'))[0].id, raoheId)
  assert.equal((await get('Taipei Main Station'))[0].id, mainStationId)
  const edit = (revision: number, body: object, key: string) => ctx.run('ben', { kind: 'edit_memory', memoryRevision: revision, edit: body }, key)

  // add_place with a place from the search
  let view = await edit(0, { kind: 'add_place', label: 'Raohe', placeId: raoheId }, 'add-raohe')
  assert.deepEqual(view.memory.candidates[0].tags, ['Food'])
  // add_place by name only, then "Match this place" (resolve) to the station: the candidate had no tags, so it gets the station's
  view = await edit(1, { kind: 'add_place', label: 'The big station' }, 'add-name')
  const bare = view.memory.candidates[1]
  assert.equal(bare.state, 'unresolved')
  assert.equal(bare.tags, undefined)
  view = await edit(2, { kind: 'resolve', candidateId: bare.id, placeId: mainStationId }, 'resolve-station')
  assert.deepEqual(view.memory.candidates[1].tags, ['Transit'])
  // A candidate that already has tags (extracted earlier, or set by hand) keeps them when it is matched.
  view = await edit(3, { kind: 'add_place', label: 'Somewhere to eat' }, 'add-eat')
  const tagged = ctx.view()
  tagged.memory.candidates[2].tags = ['Sights', 'Evening']
  saveTrip(ctx.db, tagged)
  rememberPlaces(ctx.db, tripId, [{ id: 'place-somewhere', name: 'Somewhere to eat', coordinates: { lat: 25.05, lng: 121.58 } }])
  view = await edit(4, { kind: 'resolve', candidateId: tagged.memory.candidates[2].id, placeId: 'place-somewhere' }, 'resolve-somewhere')
  assert.deepEqual(view.memory.candidates[2].tags, ['Sights', 'Evening'])
  assert.equal(view.memory.candidates[2].state, 'resolved')

  // A place matched before categories existed (no tags, no types on its place) is brought up to date by matching it again from a search:
  // no revision change, so a pending proposal stays open.
  const old = ctx.view()
  const first = old.memory.candidates[0]
  delete first.tags
  delete first.place!.types
  delete first.place!.primaryType
  saveTrip(ctx.db, old)
  const revision = old.memory.revision
  view = await edit(revision, { kind: 'resolve', candidateId: first.id, placeId: raoheId }, 'rematch')
  assert.deepEqual(view.memory.candidates[0].tags, ['Food'])
  assert.equal(view.memory.candidates[0].place?.primaryType, 'market')
  assert.equal(view.memory.revision, revision)
  // And adding a place a candidate already holds, without types, gives that candidate the category.
  const stale = ctx.view()
  delete stale.memory.candidates[1].tags
  delete stale.memory.candidates[1].place!.types
  delete stale.memory.candidates[1].place!.primaryType
  saveTrip(ctx.db, stale)
  view = await edit(revision, { kind: 'add_place', label: 'Another station stop', placeId: mainStationId }, 'add-station-again')
  assert.deepEqual(view.memory.candidates[1].tags, ['Transit'])
  assert.equal(view.memory.candidates.length, 3, 'the same place is one candidate')
})
