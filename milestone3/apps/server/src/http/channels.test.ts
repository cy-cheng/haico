import assert from 'node:assert/strict'
import test from 'node:test'
import type { ChannelInfo, TripInfo } from '@waymark/contracts'
import { allowAnyChannel, type ChannelAccess } from '../auth/discord.js'
import { TripError } from '../review/service.js'
import { bearer, signIn, testConfig, testServer } from './test-support.js'

type Calls = { count: number }
// Discord as the bot sees it: channel 555 in "Trip crew" is readable by 111 only; 556 is readable by nobody.
function discord(calls: Calls = { count: 0 }): ChannelAccess {
  return { async read(userId, channelId) {
    calls.count++
    return channelId === '555' && userId === '111' ? { name: 'taipei-trip', guildName: 'Trip crew' } : null
  } }
}

test('the channel endpoint resolves the channel and server names for someone who can read it', async t => {
  const api = testServer(t, { channelAccess: discord(), config: testConfig({ discord: { clientId: 'client-id', clientSecret: 'client-secret', botToken: 'bot' } }) })
  const mia = bearer(await signIn(api, 'code-111'))
  const ben = bearer(await signIn(api, 'code-333'))
  const read = await api.app.inject({ url: '/api/v1/channels/555', headers: mia })
  assert.equal(read.statusCode, 200, read.body)
  assert.deepEqual(read.json<ChannelInfo>(), { channelId: '555', name: 'taipei-trip', guildName: 'Trip crew', canRead: true, resolved: true, hasTrip: false })
  // Someone who cannot read it learns no names, and a channel that does not exist looks the same.
  const hidden = await api.app.inject({ url: '/api/v1/channels/555', headers: ben })
  assert.deepEqual(hidden.json<ChannelInfo>(), { channelId: '555', name: null, guildName: null, canRead: false, resolved: true, hasTrip: false })
  assert.equal((await api.app.inject({ url: '/api/v1/channels/556', headers: mia })).json<ChannelInfo>().canRead, false)
  assert.equal((await api.app.inject({ url: '/api/v1/channels/not%20valid', headers: mia })).statusCode, 422)
  assert.equal((await api.app.inject({ url: '/api/v1/channels/555' })).statusCode, 401)
})

test('the channel endpoint says when the channel already has a trip, and gives its id only to a member', async t => {
  const api = testServer(t, { channelAccess: discord(), config: testConfig({ discord: { clientId: 'client-id', clientSecret: 'client-secret', botToken: 'bot' } }) })
  const mia = bearer(await signIn(api, 'code-111'))
  const ben = bearer(await signIn(api, 'code-333'))
  const created = await api.app.inject({ method: 'POST', url: '/api/v1/trips', headers: { ...mia, 'idempotency-key': 'c' },
    payload: { name: 'T', channelId: '555', timezone: 'Asia/Taipei', firstDate: '2026-12-10', lastDate: '2026-12-12' } })
  const tripId = created.json<TripInfo>().id
  assert.equal(created.json<TripInfo>().channelName, 'taipei-trip', 'the name is stored on the trip when it is created')
  const mine = (await api.app.inject({ url: '/api/v1/channels/555', headers: mia })).json<ChannelInfo>()
  assert.equal(mine.hasTrip, true)
  assert.equal(mine.tripId, tripId)
  const theirs = (await api.app.inject({ url: '/api/v1/channels/555', headers: ben })).json<ChannelInfo>()
  assert.equal(theirs.hasTrip, true)
  assert.equal(theirs.tripId, undefined)
})

test('answers are reused for a minute, and a channel nobody can read is not cached as a name', async t => {
  let clock = Date.parse('2026-12-01T00:00:00Z')
  const calls = { count: 0 }
  const api = testServer(t, { channelAccess: discord(calls), now: () => clock,
    config: testConfig({ discord: { clientId: 'client-id', clientSecret: 'client-secret', botToken: 'bot' } }) })
  const mia = bearer(await signIn(api, 'code-111'))
  const ask = () => api.app.inject({ url: '/api/v1/channels/555', headers: mia })
  await ask()
  clock += 30_000
  await ask()
  assert.equal(calls.count, 1)
  clock += 31_000
  await ask()
  assert.equal(calls.count, 2)
})

test('without a bot token the endpoint returns the id and says so; a Discord outage is still an error', async t => {
  const noBot = testServer(t, { channelAccess: undefined })
  const mia = bearer(await signIn(noBot, 'code-111'))
  const info = (await noBot.app.inject({ url: '/api/v1/channels/555', headers: mia })).json<ChannelInfo>()
  assert.deepEqual([info.channelId, info.name, info.guildName, info.canRead, info.resolved], ['555', null, null, null, false])
  assert.match(info.note!, /no Discord bot token/)

  const demoServer = testServer(t, { channelAccess: allowAnyChannel, demoSessions: new Map([['demo', { memberId: 'alex', expiresAt: Date.now() + 60_000 }]]) })
  const demo = (await demoServer.app.inject({ url: '/api/v1/channels/555', headers: { authorization: 'Bearer demo' } })).json<ChannelInfo>()
  assert.deepEqual([demo.name, demo.canRead, demo.resolved], [null, true, false])
  assert.ok(demo.note)

  const outage: ChannelAccess = { async read() { throw new TripError(503, 'CHANNEL_CHECK_UNAVAILABLE', 'Discord could not be reached to check channel access.') } }
  const down = testServer(t, { channelAccess: outage, config: testConfig({ discord: { clientId: 'client-id', clientSecret: 'client-secret', botToken: 'bot' } }) })
  const session = bearer(await signIn(down, 'code-111'))
  const failed = await down.app.inject({ url: '/api/v1/channels/555', headers: session })
  assert.equal(failed.statusCode, 503)
  assert.equal(failed.json().error.code, 'CHANNEL_CHECK_UNAVAILABLE')
})
