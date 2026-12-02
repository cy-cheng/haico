// From milestone3: node --import tsx report/evaluation/memory.mjs
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { localConfig } from '../../apps/server/src/config.ts'
import { seedDemo, testDatabase } from '../../apps/server/src/db/index.ts'
import { buildServer } from '../../apps/server/src/http/server.ts'
import { JobQueue } from '../../apps/server/src/jobs/queue.ts'
import { extraction } from '../../apps/server/src/memory/fixtures.ts'
import { createMemoryService } from '../../apps/server/src/memory/index.ts'
import { openRouterFixtureModels, replayFetch } from '../../apps/server/src/model/fixtures.ts'
import { createOpenRouterModel } from '../../apps/server/src/model/openrouter.ts'
import { riversideSearch } from '../../apps/server/src/places/fixtures.ts'
import { createGooglePlaces } from '../../apps/server/src/places/index.ts'
import { tripUsage } from '../../apps/server/src/usage/index.ts'

const channelId = '9001'
const messageId = '5002'
const mention = 'Riverside café looks nice'
const db = testDatabase()
// Register the two synthetic member profiles before creating a separate empty trip.
seedDemo(db)
const queue = new JobQueue(db)
const replayChat = replayFetch(extraction(messageId, 'Riverside café'))
const replayPlaces = replayFetch(riversideSearch)
const memory = createMemoryService({ db, queue, adapters: {
  model: observe => createOpenRouterModel({ models: openRouterFixtureModels, fetch: replayChat, observe }),
  places: observe => createGooglePlaces({ fetch: replayPlaces, observe }),
} })
memory.register()
const tokens = { mia: randomUUID(), ben: randomUUID() }
const sessions = new Map(Object.entries(tokens).map(([memberId, token]) => [token, { memberId, expiresAt: Date.now() + 60000 }]))
const { app } = buildServer(db, { config: localConfig({ devSessions: true }), demoSessions: sessions, queue, memory })

async function request(member, path, body, expectedStatus = 200) {
  const headers = { authorization: 'Bearer ' + tokens[member], 'idempotency-key': randomUUID() }
  const response = await app.inject({ method: body ? 'POST' : 'GET', url: '/api/v1/trips' + path, headers, payload: body })
  assert.equal(response.statusCode, expectedStatus, response.body)
  return response.json()
}

// This is the server entry point called by the Discord adapter after decoding an incoming channel message.
function deliver(id, text) {
  return memory.port.onMessage(channelId, {
    id, authorId: 'ben', text, url: null, at: new Date().toISOString(), origin: 'discord',
  }, [])
}

try {
  const trip = await request('mia', '', {
    name: 'Kansai Café Trip', channelId, timezone: 'Asia/Tokyo', firstDate: '2026-12-10', lastDate: '2026-12-12',
  }, 201)
  const path = '/' + trip.id
  // Joining is a POST with no body.
  const joined = await app.inject({ method: 'POST', url: '/api/v1/trips' + path + '/join',
    headers: { authorization: 'Bearer ' + tokens.ben, 'idempotency-key': 'join-ben' } })
  assert.equal(joined.statusCode, 200, joined.body)
  const command = (member, body, status) => request(member, path + '/commands', body, status)
  const scope = { mode: 'from_message', messageId: '5001' }
  await command('mia', { kind: 'collect', scope })
  assert.equal(await deliver('5000', 'Try the earlier noodle shop'), null)
  const job = await deliver(messageId, mention)
  assert.ok(job)
  await queue.drain()
  assert.equal((await request('mia', path + '/jobs/' + job.jobId)).status, 'succeeded')
  const before = (await request('mia', path)).memory
  assert.equal(before.sources.length, 1)
  assert.equal(before.candidates.length, 1)
  const [candidate] = before.candidates
  const cities = candidate.choices.map(choice => choice.city)
  assert.deepEqual(cities, ['Kyoto', 'Osaka'])
  assert.equal(candidate.state, 'unresolved')
  assert.equal(candidate.place, null)
  assert.equal(before.sources[0].importState.status, 'needs_details')
  const resolve = placeId => ({ kind: 'edit_memory', memoryRevision: before.revision,
    edit: { kind: 'resolve', candidateId: candidate.id, placeId } })
  const bad = await command('ben', resolve('unknown-place-id'), 422)
  assert.equal(bad.error.code, 'INVALID_INPUT')
  assert.deepEqual((await request('mia', path)).memory, before)
  await command('ben', resolve('place-riverside-kyoto'))
  const resolved = (await request('mia', path)).memory
  assert.equal(before.revision, 1)
  assert.equal(resolved.revision, 2)
  assert.equal(resolved.candidates.length, 1)
  assert.equal(resolved.candidates[0].id, candidate.id)
  assert.equal(resolved.candidates[0].state, 'resolved')
  assert.equal(resolved.candidates[0].place.city, 'Kyoto')
  assert.deepEqual(resolved.candidates[0].sourceIds, [messageId])
  assert.equal(resolved.sources[0].text, mention)
  assert.equal(resolved.sources[0].importState.status, 'imported')
  const paused = await command('mia', { kind: 'pause' })
  assert.equal(paused.collection, 'paused')
  assert.equal(await deliver('5003', 'What about Nishiki Market?'), null)
  await queue.drain()
  assert.deepEqual((await request('ben', path)).memory, resolved)
  const usage = tripUsage(db, trip.id)
  assert.equal(usage.chat.attempts, 1)
  assert.equal(usage.places.attempts, 1)
  console.log(JSON.stringify({
    node: process.version, transport: 'Fastify.inject with in-process channel message delivery',
    providers: 'Synthetic OpenRouter and Google Places response replays',
    scope, source: mention, sourceId: messageId, sourceAuthor: 'ben',
    before: { state: candidate.state, cities, place: candidate.place, revision: before.revision, importStatus: before.sources[0].importState.status },
    unknownPlace: { status: 422, code: bad.error.code },
    after: { state: resolved.candidates[0].state, city: resolved.candidates[0].place.city, revision: resolved.revision,
      importStatus: resolved.sources[0].importState.status, sourceIds: resolved.candidates[0].sourceIds },
    collectionAfterPause: paused.collection, sourceIdsAfterPause: resolved.sources.map(s => s.id),
    jobsForEarlierOrPausedPosts: 0, replayedExtractionCalls: usage.chat.attempts, replayedPlaceSearches: usage.places.attempts,
  }, null, 2))
} finally {
  await queue.stop()
  await app.close()
  db.close()
}
