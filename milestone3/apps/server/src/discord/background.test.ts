import assert from 'node:assert/strict'
import test from 'node:test'
import { testDatabase } from '../db/index.js'
import { JobQueue } from '../jobs/queue.js'
import { testServer } from '../http/test-support.js'
import { connectInBackground, retryDelay } from './background.js'
import type { DiscordConnection } from './wire.js'

const fakeConnection = (closed: string[] = []) => ({ bot: { client: {} }, async close() { closed.push('closed') } }) as unknown as DiscordConnection

test('the delay doubles from the first failure and stops growing at its cap', () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 20, 99].map(n => retryDelay(n, 2000, 60_000)), [2000, 4000, 8000, 16_000, 32_000, 60_000, 60_000, 60_000])
})

test('a failing connect is logged and retried with backoff, and onConnected fires once it works', async () => {
  const delays: number[] = []
  const logs: string[] = []
  let tries = 0
  let connectedWith: DiscordConnection | undefined
  const background = connectInBackground({
    connect: async () => { if (++tries < 4) throw new Error('Discord is down'); return fakeConnection() },
    onConnected: connection => { connectedWith = connection },
    log: message => logs.push(message), initialDelayMs: 1000, maxDelayMs: 3000,
    sleep: async ms => { delays.push(ms) },
  })
  await background.settled
  assert.equal(tries, 4)
  assert.deepEqual(delays, [1000, 2000, 3000], 'doubling, then capped')
  assert.equal(logs.length, 3)
  assert.ok(connectedWith && background.connection() === connectedWith)
  await background.stop()
})

test('retrying can be bounded, and stop ends it and closes a connection that arrives late', async () => {
  let attempts = 0
  const capped = connectInBackground({ connect: async () => { attempts++; throw new Error('no') }, onConnected: () => assert.fail(), log: () => {}, maxAttempts: 3, sleep: async () => {} })
  await capped.settled
  assert.equal(attempts, 3)

  const closed: string[] = []
  let release!: () => void
  let connected = false
  const slow = connectInBackground({
    connect: () => new Promise<DiscordConnection>(resolve => { release = () => resolve(fakeConnection(closed)) }),
    onConnected: () => { connected = true }, log: () => {},
  })
  const stopping = slow.stop()
  release()
  await stopping
  await slow.settled
  assert.equal(connected, false, 'a bot that connects after shutdown began is never announced as on')
  assert.deepEqual(closed, ['closed'])
  await slow.stop()
  assert.deepEqual(closed, ['closed'], 'stop twice closes once')
})

test('when Discord fails at boot the API and the job worker keep running, and discordBot turns true only after it connects', async t => {
  const db = testDatabase()
  const queue = new JobQueue(db, { pollMs: 10, onError: () => {} })
  queue.register('work', { async run() { return { kind: 'memory', revision: 1 } } })
  const capabilities = { transcription: false, discordBot: false }
  const api = testServer(t, { db, queue, capabilities })
  queue.start()
  db.prepare('INSERT INTO trips(id, channel_id, snapshot) VALUES (?, ?, ?)').run('t1', 'c1', JSON.stringify({
    trip: { id: 't1', name: 't', channelId: 'c1', timezone: 'Asia/Taipei', firstDate: '2026-12-01', lastDate: '2026-12-02' },
    members: [{ id: 'mia', name: 'Mia' }], collection: 'inactive', epoch: 0, scope: null,
    memory: { revision: 0, summaries: [], candidates: [], preferences: [], sources: [] }, accepted: null, pending: [],
  }))
  let fail = true
  let retried!: () => void
  const firstFailure = new Promise<void>(resolve => { retried = resolve })
  const background = connectInBackground({
    connect: async () => { if (fail) { retried(); throw new Error('invalid token') } return fakeConnection() },
    onConnected: () => { capabilities.discordBot = true },
    log: () => {}, sleep: async () => { await new Promise(resolve => setTimeout(resolve, 5)) },
  })
  await firstFailure
  assert.equal((await api.app.inject({ url: '/health' })).statusCode, 200)
  assert.equal((await api.app.inject({ url: '/api/v1/capabilities' })).json().discordBot, false)
  const { jobId } = queue.enqueue({ tripId: 't1', memberId: 'mia', kind: 'work', payload: {} })
  for (let waited = 0; queue.get('t1', jobId)?.status !== 'succeeded' && waited < 100; waited++) await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(queue.get('t1', jobId)?.status, 'succeeded', 'the worker runs while Discord is down')

  fail = false
  await background.settled
  assert.equal((await api.app.inject({ url: '/api/v1/capabilities' })).json().discordBot, true)
  await background.stop()
})
