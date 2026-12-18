import assert from 'node:assert/strict'
import test from 'node:test'
import { testDatabase } from '../db/index.js'
import { JobQueue } from '../jobs/queue.js'
import type { RouteService } from '../routes/service.js'
import { testConfig, testServer } from './test-support.js'

const handler = { async run() { return { kind: 'memory' as const, revision: 1 } } } as never

test('capabilities are public and all off on a server with no providers', async t => {
  const api = testServer(t)
  const response = await api.app.inject({ url: '/api/v1/capabilities' })
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), {
    planner: false, routes: false, placeSearch: false, imports: false, summaries: false, suggestions: false,
    transcription: false, discordBot: false, discordLogin: true,
  })
})

test('capabilities follow what the start-up code registered', async t => {
  const db = testDatabase()
  t.after(() => db.close())
  const queue = new JobQueue(db)
  for (const kind of ['plan.draft', 'plan.revise', 'answer', 'summarize', 'suggest']) queue.register(kind, handler)
  const api = testServer(t, {
    db, queue, routes: {} as RouteService, memory: { canSearch: true } as never,
    config: testConfig({ discord: { clientId: null, clientSecret: null, botToken: 'bot' } }),
    capabilities: { transcription: true },
  })
  assert.deepEqual((await api.app.inject({ url: '/api/v1/capabilities' })).json(), {
    planner: true, routes: true, placeSearch: true, imports: false, summaries: true, suggestions: true,
    transcription: true, discordBot: true, discordLogin: false,
  })
})
