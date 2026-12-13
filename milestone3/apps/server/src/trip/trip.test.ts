import assert from 'node:assert/strict'
import test from 'node:test'
import type { Job, JobRef, TripInfo, TripView } from '@waymark/contracts'
import { openDatabase, seedDemo } from '../db/index.js'
import { bearer, fakeChannels, inviteFor, publicUrl, signIn, testServer, type Readable } from '../http/test-support.js'
import { seedReviewDemo } from '../review/seed-proposal.js'
import { calendarLinks, signCalendarUrl, verifyCalendarLink } from './calendar-link.js'
import { planRequestText } from './request-text.js'
import { jobKind } from './service.js'

const newTrip = {
  name: 'New Taipei autumn', channelId: '9001', timezone: 'Asia/Taipei', firstDate: '2026-12-10', lastDate: '2026-12-13',
  details: { cities: ['New Taipei'], stay: null, flights: null, pace: ['relaxed'] },
}

async function twoPeople(t: import('node:test').TestContext, readable: Readable = { '9001': ['111', '222'], '9002': ['111'] }) {
  const api = testServer(t, { channelAccess: fakeChannels(readable) })
  const mia = bearer(await signIn(api, 'code-111'))
  const alex = bearer(await signIn(api, 'code-222'))
  const ben = bearer(await signIn(api, 'code-333'))
  const create = (headers: object, payload: object, key = 'create-1') => api.app.inject({
    method: 'POST', url: '/api/v1/trips', headers: { ...headers, 'idempotency-key': key }, payload,
  })
  const join = (headers: object, id: string, key = 'join-1', invite: string | undefined = inviteFor(api.db, id)) => api.app.inject({
    method: 'POST', url: `/api/v1/trips/${id}/join`, headers: { ...headers, 'idempotency-key': key }, ...(invite && { payload: { invite } }),
  })
  return { ...api, mia, alex, ben, create, join }
}

test('a member who can read the channel creates a trip, and only members can read it', async t => {
  const api = await twoPeople(t)
  const created = await api.create(api.mia, newTrip)
  assert.equal(created.statusCode, 201, created.body)
  const info = created.json<TripInfo>()
  assert.equal(info.creatorId, '111')
  assert.equal(info.channelName, 'channel-9001')
  assert.equal(info.name, newTrip.name)

  const view = (await api.app.inject({ url: `/api/v1/trips/${info.id}`, headers: api.mia })).json<TripView>()
  assert.deepEqual(view.members, [{ id: '111', name: 'Mia', role: 'organizer' }])
  assert.equal(view.collection, 'inactive')
  assert.equal(view.accepted, null)
  assert.equal(view.memory.revision, 0)
  assert.deepEqual(view.pending, [])

  // Every read and write on the trip refuses a signed-in outsider.
  for (const [method, url] of [
    ['GET', ''], ['GET', '/proposals/p1'], ['GET', '/jobs/j1'], ['GET', '/calendar.ics?version=1'], ['POST', '/commands'],
  ] as const) {
    const result = await api.app.inject({ method, url: `/api/v1/trips/${info.id}${url}`, headers: { ...api.alex, 'idempotency-key': 'k' }, payload: method === 'POST' ? { kind: 'pause' } : undefined })
    assert.equal(result.statusCode, 403, method + ' ' + url)
  }
  assert.deepEqual((await api.app.inject({ url: '/api/v1/trips', headers: api.alex })).json(), [])
  assert.equal((await api.app.inject({ url: '/api/v1/trips/nope', headers: api.alex })).statusCode, 404)
  assert.equal((await api.app.inject({ url: `/api/v1/trips/${info.id}` })).statusCode, 401)
})

test('creating a trip needs channel access, a free channel and a valid body', async t => {
  const api = await twoPeople(t)
  const denied = await api.create(api.ben, newTrip)
  assert.equal(denied.statusCode, 403)
  assert.equal(denied.json().error.code, 'FORBIDDEN')
  assert.equal((await api.create(api.mia, newTrip, 'a')).statusCode, 201)
  const taken = await api.create(api.alex, newTrip, 'b')
  assert.equal(taken.statusCode, 409)
  assert.equal(taken.json().error.code, 'CHANNEL_ALREADY_BOUND')

  for (const body of [
    { ...newTrip, name: '  ' }, { ...newTrip, timezone: 'Mars/Base' }, { ...newTrip, firstDate: '2026-02-30' },
    { ...newTrip, lastDate: '2026-12-01' }, { ...newTrip, extra: true }, { ...newTrip, channelId: 'a b' },
    { ...newTrip, lastDate: '2027-12-13' }, { ...newTrip, details: { cities: 'New Taipei' } },
  ]) {
    const result = await api.create(api.mia, { ...body, channelId: body.channelId === 'a b' ? 'a b' : '9002' }, 'bad-' + JSON.stringify(body).length)
    assert.equal(result.statusCode, 422, JSON.stringify(body))
    assert.equal(result.json().error.code, 'INVALID_INPUT')
  }
  const missingKey = await api.app.inject({ method: 'POST', url: '/api/v1/trips', headers: api.mia, payload: { ...newTrip, channelId: '9002' } })
  assert.equal(missingKey.statusCode, 422)
  assert.equal((await api.app.inject({ method: 'POST', url: '/api/v1/trips', headers: { 'idempotency-key': 'x' }, payload: newTrip })).statusCode, 401)
})

test('retrying a create or join with the same key returns the first result, and a changed body is a conflict', async t => {
  const api = await twoPeople(t)
  const first = (await api.create(api.mia, newTrip, 'same')).json<TripInfo>()
  const retry = await api.create(api.mia, Object.fromEntries(Object.entries(newTrip).reverse()), 'same')
  assert.equal(retry.statusCode, 201)
  assert.equal(retry.json<TripInfo>().id, first.id)
  const changed = await api.create(api.mia, { ...newTrip, name: 'Another name' }, 'same')
  assert.equal(changed.statusCode, 409)
  assert.equal(changed.json().error.code, 'KEY_REUSED')
  assert.equal(api.db.prepare('SELECT count(*) AS n FROM trips').get()?.n, 1)

  const joined = await api.join(api.alex, first.id, 'j')
  assert.equal(joined.statusCode, 200, joined.body)
  assert.deepEqual(joined.json<TripView>().members.map(member => member.id), ['111', '222'])
  const again = await api.join(api.alex, first.id, 'j')
  assert.equal(again.statusCode, 200)
  assert.deepEqual(again.json<TripView>().members.map(member => member.id), ['111', '222'])
  const other = await api.join(api.alex, first.id, 'a-new-key')
  assert.deepEqual(other.json<TripView>().members.map(member => member.id), ['111', '222'], 'joining twice adds one member')
  // The same key cannot be reused for another trip's join.
  const second = (await api.create(api.mia, { ...newTrip, channelId: '9002' }, 'c2')).json<TripInfo>()
  assert.equal((await api.join(api.alex, second.id, 'j')).statusCode, 403, 'a retried key never skips the channel check on another trip')
})

test('joining needs the invite trip, a signed-in member and read access to its channel', async t => {
  const api = await twoPeople(t)
  const info = (await api.create(api.mia, newTrip)).json<TripInfo>()
  const refused = await api.join(api.ben, info.id)
  assert.equal(refused.statusCode, 403)
  const tripRow = () => api.db.prepare('SELECT snapshot FROM trips WHERE id = ?').get(info.id)
  assert.ok(!String(tripRow()?.snapshot).includes('333'))
  assert.equal((await api.join(api.alex, 'missing')).statusCode, 404)
  assert.equal((await api.app.inject({ method: 'POST', url: `/api/v1/trips/${info.id}/join`, headers: { 'idempotency-key': 'k' } })).statusCode, 401)
  assert.equal((await api.app.inject({ method: 'POST', url: `/api/v1/trips/${info.id}/join`, headers: api.alex })).statusCode, 422)

  const joined = await api.join(api.alex, info.id)
  assert.equal(joined.statusCode, 200)
  // A new member sees the same trip and can use its routes.
  assert.equal((await api.app.inject({ url: `/api/v1/trips/${info.id}`, headers: api.alex })).statusCode, 200)
  assert.deepEqual((await api.app.inject({ url: '/api/v1/trips', headers: api.alex })).json<TripInfo[]>().map(trip => trip.id), [info.id])
  // Once joined, the member can use the trip's commands.
  const paused = await api.app.inject({ method: 'POST', url: `/api/v1/trips/${info.id}/commands`, headers: { ...api.alex, 'idempotency-key': 'p' }, payload: { kind: 'pause' } })
  assert.equal(paused.statusCode, 200)
})

test('several trips live side by side, and the seeded demo trip keeps working for demo sessions', async t => {
  const db = openDatabase(':memory:')
  seedDemo(db)
  seedReviewDemo(db)
  const demoExpiry = Date.now() + 60_000
  const demo = new Map([['demo-alex', { memberId: 'alex', expiresAt: demoExpiry }]])
  const api = testServer(t, { db, demoSessions: demo, channelAccess: fakeChannels({ '9001': ['111'] }) })
  t.after(() => db.close())
  const mia = bearer(await signIn(api, 'code-111'))
  const own = (await api.app.inject({ method: 'POST', url: '/api/v1/trips', headers: { ...mia, 'idempotency-key': 'k' }, payload: newTrip })).json<TripInfo>()
  const alex = { authorization: 'Bearer demo-alex' }
  assert.deepEqual((await api.app.inject({ url: '/api/v1/trips', headers: alex })).json<TripInfo[]>().map(trip => trip.id), ['taipei'])
  assert.deepEqual((await api.app.inject({ url: '/api/v1/trips', headers: mia })).json<TripInfo[]>().map(trip => trip.id), [own.id])
  assert.equal((await api.app.inject({ url: '/api/v1/trips/taipei', headers: alex })).statusCode, 200)
  assert.equal((await api.app.inject({ url: '/api/v1/trips/taipei', headers: mia })).statusCode, 403)
  assert.equal((await api.app.inject({ url: '/api/v1/trips/taipei/proposals/p7', headers: mia })).statusCode, 403)
  assert.deepEqual((await api.app.inject({ url: '/api/v1/me', headers: alex })).json(), { id: 'alex', name: 'Alex', expiresAt: new Date(demoExpiry).toISOString() })
})

test('background commands are queued once per key, refused until a module serves them, and stay inside the trip', async t => {
  const api = await twoPeople(t)
  const info = (await api.create(api.mia, newTrip)).json<TripInfo>()
  await api.join(api.alex, info.id)
  const post = (headers: object, payload: object, key: string) => api.app.inject({
    method: 'POST', url: `/api/v1/trips/${info.id}/commands`, headers: { ...headers, 'idempotency-key': key }, payload,
  })
  const summarize = { kind: 'summarize', range: { mode: 'all_earlier' } }
  const unserved = await post(api.mia, summarize, 's')
  assert.equal(unserved.statusCode, 422)
  assert.equal(unserved.json().error.code, 'UNSUPPORTED_COMMAND')

  const seen: unknown[] = []
  api.queue.register('summarize', {
    async run(ctx) {
      seen.push(ctx.job.payload)
      return { kind: 'summary', summaryId: 'sum1', sourceIds: [] }
    },
  })
  const first = await post(api.mia, summarize, 's')
  assert.equal(first.statusCode, 202, first.body)
  const { jobId } = first.json<JobRef>()
  assert.deepEqual((await post(api.mia, summarize, 's')).json<JobRef>(), { jobId }, 'the same key returns the same job')
  assert.equal((await post(api.mia, { kind: 'summarize', range: { mode: 'from_here', messageId: 'm1' } }, 's')).statusCode, 409)
  // A different member with the same key is a different request.
  assert.notEqual((await post(api.alex, summarize, 's')).json<JobRef>().jobId, jobId)
  assert.deepEqual((await api.app.inject({ url: `/api/v1/trips/${info.id}/jobs/${jobId}`, headers: api.mia })).json<Job>(), { id: jobId, status: 'queued' })
  assert.equal((await api.app.inject({ url: `/api/v1/trips/${info.id}/jobs/${jobId}`, headers: api.ben })).statusCode, 403)
  await api.queue.drain()
  assert.deepEqual((await api.app.inject({ url: `/api/v1/trips/${info.id}/jobs/${jobId}`, headers: api.alex })).json<Job>(),
    { id: jobId, status: 'succeeded', result: { kind: 'summary', summaryId: 'sum1', sourceIds: [] } })
  assert.equal(seen.length, 2)

  // A job id from one trip is invisible in another trip.
  const other = (await api.create(api.mia, { ...newTrip, channelId: '9002' }, 'second')).json<TripInfo>()
  assert.equal((await api.app.inject({ url: `/api/v1/trips/${other.id}/jobs/${jobId}`, headers: api.mia })).statusCode, 404)
})

test('a draft request stores its source and is checked against the current version before it is queued', async t => {
  const api = await twoPeople(t)
  const info = (await api.create(api.mia, newTrip)).json<TripInfo>()
  api.queue.register('plan.draft', { async run(ctx) { return { kind: 'clarify', question: String(ctx.job.meta.requestSourceId) } } })
  const post = (payload: object, key: string) => api.app.inject({
    method: 'POST', url: `/api/v1/trips/${info.id}/commands`, headers: { ...api.mia, 'idempotency-key': key }, payload,
  })
  const draft = { kind: 'plan', base: { planVersion: 0, memoryRevision: 0 }, request: { kind: 'draft', instruction: 'Three relaxed days' } }
  const stale = await post({ ...draft, base: { planVersion: 1, memoryRevision: 0 } }, 'stale')
  assert.equal(stale.statusCode, 409)
  assert.deepEqual(stale.json().error.current, { planVersion: 0, memoryRevision: 0 })
  const accepted = await post(draft, 'draft')
  assert.equal(accepted.statusCode, 202, accepted.body)
  await post(draft, 'draft')
  const view = (await api.app.inject({ url: `/api/v1/trips/${info.id}`, headers: api.mia })).json<TripView>()
  assert.equal(view.memory.sources.length, 1, 'a retried key adds one request source')
  assert.equal(view.memory.sources[0].origin, 'app')
  assert.equal(view.memory.sources[0].authorId, '111')
  assert.equal(view.memory.sources[0].url, null)
  assert.equal(view.memory.sources[0].text, 'Three relaxed days', 'the source is what the member asked, not the command JSON')
  assert.equal(view.memory.revision, 0)
  await api.queue.drain()
  const job = (await api.app.inject({ url: `/api/v1/trips/${info.id}/jobs/${accepted.json<JobRef>().jobId}`, headers: api.mia })).json<Job>()
  assert.deepEqual(job, { id: accepted.json<JobRef>().jobId, status: 'succeeded', result: { kind: 'clarify', question: view.memory.sources[0].id } })
  assert.equal(jobKind(draft as never), 'plan.draft')
  for (const bad of [
    { ...draft, request: { kind: 'revise' } }, { ...draft, request: { kind: 'draft', context: { date: 'tomorrow' } } },
    { kind: 'answer', jobId: 'j', text: 'a', optionId: 'o' }, { kind: 'retry_import' }, { kind: 'summarize', range: { mode: 'later' } },
  ]) {
    assert.equal((await post(bad, 'bad')).statusCode, 422, JSON.stringify(bad))
  }
})

test('a request without words is stored as a readable line, never as JSON', async t => {
  const api = await twoPeople(t)
  const info = (await api.create(api.mia, newTrip)).json<TripInfo>()
  api.queue.register('plan.draft', { async run() { return { kind: 'clarify', question: 'ok' } } })
  const post = (payload: object, key: string) => api.app.inject({
    method: 'POST', url: `/api/v1/trips/${info.id}/commands`, headers: { ...api.mia, 'idempotency-key': key }, payload,
  })
  assert.equal((await post({ kind: 'plan', base: { planVersion: 0, memoryRevision: 0 }, request: { kind: 'draft' } }, 'empty')).statusCode, 202)
  const view = (await api.app.inject({ url: `/api/v1/trips/${info.id}`, headers: api.mia })).json<TripView>()
  assert.deepEqual(view.memory.sources.map(source => source.text), ['Plan the trip'])
  const none = { memory: { summaries: [] } } as never
  assert.equal(planRequestText(none, { kind: 'revise', instruction: '   ' }), 'Revise the plan')
  assert.equal(planRequestText(none, { kind: 'draft', instruction: ' Plan our 3 days ' }), 'Plan our 3 days')
})

test('a signed calendar link downloads one accepted version for one member until it expires', async t => {
  const db = openDatabase(':memory:')
  seedDemo(db)
  seedReviewDemo(db)
  const api = testServer(t, { db })
  t.after(() => db.close())
  const links = calendarLinks(db, api.config)
  const link = links('taipei', 1, 'alex')
  assert.ok(link.url.startsWith(publicUrl + '/calendar/taipei.ics?'))
  assert.ok(Date.parse(link.expiresAt) > Date.now())
  const path = link.url.slice(publicUrl.length)
  const download = await api.app.inject({ url: path })
  assert.equal(download.statusCode, 200, download.body)
  assert.match(download.headers['content-type'] as string, /^text\/calendar/)
  assert.match(download.headers['content-disposition'] as string, /attachment; filename="waymark-v1\.ics"/)
  assert.match(download.body, /BEGIN:VCALENDAR[\s\S]*SUMMARY:Chiang Kai-shek Memorial Hall/)
  assert.equal(download.headers['access-control-allow-origin'], undefined)

  const tamper = (from: string, to: string) => api.app.inject({ url: path.replace(from, to) })
  for (const result of [
    await tamper('version=1', 'version=2'), await tamper('member=alex', 'member=mia'), await tamper('taipei.ics', 'other.ics'),
    await tamper(/sig=.*/.exec(path)![0], 'sig=AAAA'), await tamper(/exp=\d+/.exec(path)![0], 'exp=9999999999'),
    await api.app.inject({ url: '/calendar/taipei.ics' }), await api.app.inject({ url: '/calendar/taipei?version=1' }),
  ]) {
    assert.equal(result.statusCode, 401)
    assert.equal(result.json().error.code, 'UNAUTHENTICATED')
  }
  const expired = signCalendarUrl({ publicUrl, secret: 'x', tripId: 'taipei', version: 1, memberId: 'alex', now: 0, ttlSeconds: 10 })
  assert.equal(expired.expiresAt, '1970-01-01T00:00:10.000Z')
  assert.equal(verifyCalendarLink('x', { tripId: 'taipei', version: 1, memberId: 'alex', exp: 10, sig: new URL(expired.url).searchParams.get('sig')!, now: 9_999 }), true)
  assert.equal(verifyCalendarLink('x', { tripId: 'taipei', version: 1, memberId: 'alex', exp: 10, sig: new URL(expired.url).searchParams.get('sig')!, now: 10_000 }), false)
  assert.equal(verifyCalendarLink('y', { tripId: 'taipei', version: 1, memberId: 'alex', exp: 10, sig: new URL(expired.url).searchParams.get('sig')!, now: 0 }), false)
  assert.throws(() => signCalendarUrl({ publicUrl, secret: 'x', tripId: 'taipei', version: 0, memberId: 'alex' }))
  assert.throws(() => signCalendarUrl({ publicUrl, secret: 'x', tripId: 'taipei', version: 1, memberId: 'alex', ttlSeconds: 7 * 24 * 3600 }))

  // A version that was never accepted is 404, and a member who left the trip is refused even with a valid signature.
  assert.equal((await api.app.inject({ url: links('taipei', 5, 'alex').url.slice(publicUrl.length) })).statusCode, 404)
  assert.equal((await api.app.inject({ url: links('taipei', 1, 'stranger').url.slice(publicUrl.length) })).statusCode, 403)
  // The same secret survives a restart because it lives in SQLite.
  assert.equal(calendarLinks(db, api.config)('taipei', 1, 'alex', 600).url.split('sig=')[1].length > 20, true)
  assert.equal((await api.app.inject({ url: calendarLinks(db, api.config)('taipei', 1, 'alex').url.slice(publicUrl.length) })).statusCode, 200)
})
