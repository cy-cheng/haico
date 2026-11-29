import assert from 'node:assert/strict'
import test from 'node:test'
import type { TripInfo } from '@waymark/contracts'
import { testDatabase } from '../db/index.js'
import { JobFailure, JobQueue } from '../jobs/queue.js'
import { createMemoryService } from '../memory/index.js'
import { bearer, demoTokens, fakeChannels, inviteFor, signIn, testConfig, testServer, type Readable } from './test-support.js'

const newTrip = {
  name: 'New Taipei autumn', channelId: '9001', timezone: 'Asia/Taipei', firstDate: '2026-12-10', lastDate: '2026-12-13',
}

test('every trip route re-checks channel read: a revoked member gets 403, a command at once and a read after the short TTL', async t => {
  const readable: Readable = { '9001': ['111', '222'] }
  let clock = Date.now()
  let asked = 0
  const access = { async read(user: string, channel: string) { asked++; return fakeChannels(readable).read(user, channel) } }
  const api = testServer(t, { channelAccess: access, now: () => clock })
  const mia = bearer(await signIn(api, 'code-111'))
  const alex = bearer(await signIn(api, 'code-222'))
  const info = (await api.app.inject({ method: 'POST', url: '/api/v1/trips', headers: { ...mia, 'idempotency-key': 'c1' }, payload: newTrip })).json<TripInfo>()
  assert.equal((await api.app.inject({ method: 'POST', url: `/api/v1/trips/${info.id}/join`, headers: { ...alex, 'idempotency-key': 'j1' }, payload: { invite: inviteFor(api.db, info.id) } })).statusCode, 200)

  const get = (path: string, headers = alex) => api.app.inject({ url: `/api/v1/trips/${info.id}${path}`, headers })
  const command = (key: string) => api.app.inject({
    method: 'POST', url: `/api/v1/trips/${info.id}/commands`, headers: { ...alex, 'idempotency-key': key }, payload: { kind: 'pause' },
  })
  assert.equal((await get('')).statusCode, 200)
  const before = asked
  assert.equal((await get('')).statusCode, 200)
  assert.equal(asked, before, 'a recent yes is remembered, so reading the trip does not ask Discord every time')

  // Alex loses the channel. The cached yes still covers reads for a moment, but a command asks again and is refused.
  readable['9001'] = ['111']
  assert.equal((await get('')).statusCode, 200)
  const refused = await command('k1')
  assert.equal(refused.statusCode, 403)
  assert.equal(refused.json().error.code, 'FORBIDDEN')
  for (const path of ['', '/proposals/p1', '/jobs/j1', '/versions', '/versions/1', '/places/search?q=cafe', '/calendar.ics?version=1', '/routes?version=1&from=a&to=b']) {
    const result = await get(path)
    assert.equal(result.statusCode, path.startsWith('/routes') ? 404 : 403, path)
  }
  // Mia, who still reads the channel, is not affected, and the command did not run for Alex.
  assert.equal((await get('', mia)).statusCode, 200)
  assert.equal((await get('', mia)).json().collection, 'inactive')

  // Regaining access restores it; losing it again is noticed once the remembered yes has expired.
  readable['9001'] = ['111', '222']
  assert.equal((await get('')).statusCode, 200)
  readable['9001'] = ['111']
  clock += 31_000
  assert.equal((await get('')).statusCode, 403)
})

test('the local preview is unaffected: demo tokens skip the channel check, and a dev server allows any channel', async t => {
  const db = testDatabase()
  t.after(() => db.close())
  const api = testServer(t, { db, demoSessions: demoTokens(), channelAccess: fakeChannels({}) })
  db.prepare('INSERT INTO trips(id, channel_id, snapshot) VALUES (?, ?, ?)').run('taipei', 'demo-channel', JSON.stringify({
    trip: { id: 'taipei', name: 'Taipei', channelId: 'demo-channel', timezone: 'Asia/Taipei', firstDate: '2026-12-01', lastDate: '2026-12-02', creatorId: 'alex' },
    members: [{ id: 'alex', name: 'Alex' }], collection: 'inactive', epoch: 0, scope: null,
    memory: { revision: 0, summaries: [], candidates: [], preferences: [], sources: [] }, accepted: null, pending: [],
  }))
  const view = await api.app.inject({ url: '/api/v1/trips/taipei', headers: { authorization: 'Bearer demo-alex' } })
  assert.equal(view.statusCode, 200, view.body)
  const dev = testServer(t, { config: testConfig({ devSessions: true }), channelAccess: undefined, demoSessions: demoTokens() })
  assert.equal((await dev.app.inject({ url: '/api/v1/trips/none', headers: { authorization: 'Bearer demo-alex' } })).statusCode, 404)
})

test('summarize with collection off answers 409, and a JobFailure thrown while validating maps to its own status instead of 500', async t => {
  const db = testDatabase()
  t.after(() => db.close())
  const queue = new JobQueue(db)
  const memory = createMemoryService({ db, queue, adapters: { model: () => ({ generate: async () => ({}) }) as never } })
  memory.register()
  const api = testServer(t, { db, queue, memory, demoSessions: demoTokens(), channelAccess: fakeChannels({}) })
  db.prepare('INSERT INTO trips(id, channel_id, snapshot) VALUES (?, ?, ?)').run('taipei', 'c', JSON.stringify({
    trip: { id: 'taipei', name: 'Taipei', channelId: 'c', timezone: 'Asia/Taipei', firstDate: '2026-12-01', lastDate: '2026-12-02', creatorId: 'alex' },
    members: [{ id: 'alex', name: 'Alex' }], collection: 'inactive', epoch: 0, scope: null,
    memory: { revision: 0, summaries: [], candidates: [], preferences: [], sources: [] }, accepted: null, pending: [],
  }))
  const post = (key: string) => api.app.inject({
    method: 'POST', url: '/api/v1/trips/taipei/commands', headers: { authorization: 'Bearer demo-alex', 'idempotency-key': key },
    payload: { kind: 'summarize', range: { mode: 'all_earlier' } },
  })
  const inactive = await post('s1')
  assert.equal(inactive.statusCode, 409, inactive.body)
  assert.equal(inactive.json().error.code, 'INVALID_INPUT')

  // A handler that refuses with a JobFailure while validating is still a clean 4xx.
  const other = new JobQueue(testDatabase())
  let code = 'NOT_FOUND'
  other.register('summarize', { async run() { return { kind: 'memory', revision: 0 } }, validate() { throw new JobFailure(code, 'nope') } })
  const second = testServer(t, { db, queue: other, demoSessions: demoTokens(), channelAccess: fakeChannels({}) })
  const missing = await second.app.inject({
    method: 'POST', url: '/api/v1/trips/taipei/commands', headers: { authorization: 'Bearer demo-alex', 'idempotency-key': 's2' },
    payload: { kind: 'summarize', range: { mode: 'all_earlier' } },
  })
  assert.equal(missing.statusCode, 404)
  assert.equal(missing.json().error.code, 'NOT_FOUND')
  code = 'SOMETHING_ELSE'
  const unknown = await second.app.inject({
    method: 'POST', url: '/api/v1/trips/taipei/commands', headers: { authorization: 'Bearer demo-alex', 'idempotency-key': 's3' },
    payload: { kind: 'summarize', range: { mode: 'all_earlier' } },
  })
  assert.equal(unknown.statusCode, 500)
  assert.equal(unknown.json().error.code, 'INTERNAL')
})
