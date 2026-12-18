import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import type { ApiError, ExitCommand, Job, Proposal, SyncCommand, TripExit, TripInfo, TripView } from '@waymark/contracts'
import { seedDemo, testDatabase } from '../db/index.js'
import { bearer, fakeChannels, inviteFor, signIn, testServer, type Readable } from '../http/test-support.js'
import { seedReviewDemo } from '../review/seed-proposal.js'

// ---- The seeded Taipei trip (Mia organizer; Alex, Ben, Yuki members) with demo tokens ----
const tokens = new Map(['mia', 'alex', 'ben', 'yuki', 'zed'].map(id => ['t-' + id, { memberId: id, expiresAt: Date.now() + 3_600_000 }]))

function demo(t: TestContext) {
  const db = testDatabase()
  seedDemo(db)
  seedReviewDemo(db)
  const api = testServer(t, { db, demoSessions: tokens })
  const as = (id: string) => ({ authorization: 'Bearer t-' + id })
  let n = 0
  const send = (who: string, payload: SyncCommand | ExitCommand | object, key = 'k' + ++n) => api.app.inject({
    method: 'POST', url: '/api/v1/trips/taipei/commands', headers: { ...as(who), 'idempotency-key': key }, payload,
  })
  const get = (who: string, path = '') => api.app.inject({ url: '/api/v1/trips/taipei' + path, headers: as(who) })
  const view = async (who = 'mia') => (await get(who)).json<TripView>()
  const ok = async (who: string, payload: object) => {
    const response = await send(who, payload)
    assert.equal(response.statusCode, 200, response.body)
    return response.json<TripView>()
  }
  const refused = async (who: string, payload: object, status: number, code: string) => {
    const response = await send(who, payload)
    assert.equal(response.statusCode, status, response.body)
    assert.equal(response.json<ApiError>().error.code, code)
  }
  return { ...api, db, as, send, get, view, ok, refused }
}

test('the creator is the organizer, and only the organizer may use the organizer-only commands', async t => {
  const api = demo(t)
  const view = await api.view('alex')
  assert.deepEqual(view.members.map(member => [member.id, member.role]), [['mia', 'organizer'], ['alex', 'member'], ['ben', 'member'], ['yuki', 'member']])
  assert.equal(view.trip.organizerId, 'mia')
  assert.equal(view.trip.applyPolicy, 'anyone')
  assert.equal(view.formerMembers, undefined)

  const organizerOnly = [
    { kind: 'remove_member', memberId: 'ben' }, { kind: 'rotate_invite' }, { kind: 'archive_trip' }, { kind: 'unarchive_trip' },
    { kind: 'delete_trip', confirmName: 'Taipei Fall Trip' }, { kind: 'transfer_organizer', memberId: 'alex' }, { kind: 'update_trip', applyPolicy: 'organizer' },
  ]
  for (const command of organizerOnly) await api.refused('alex', command, 403, 'ORGANIZER_ONLY')
  // Nothing happened, and the same member can still edit what is not organizer-only.
  assert.equal((await api.view()).members.length, 4)
  assert.equal((await api.ok('alex', { kind: 'update_trip', name: 'Taipei Autumn' })).trip.name, 'Taipei Autumn')
  // An outsider is not a member at all.
  assert.equal((await api.send('zed', { kind: 'rotate_invite' })).statusCode, 403)
  assert.equal((await api.send('zed', { kind: 'rotate_invite' })).json<ApiError>().error.code, 'FORBIDDEN')
})

test('transfer_organizer moves the role to another member, and the old organizer is an ordinary member afterwards', async t => {
  const api = demo(t)
  await api.refused('mia', { kind: 'transfer_organizer', memberId: 'mia' }, 422, 'INVALID_INPUT')
  await api.refused('mia', { kind: 'transfer_organizer', memberId: 'nobody' }, 404, 'NOT_FOUND')
  const moved = await api.ok('mia', { kind: 'transfer_organizer', memberId: 'alex' })
  assert.deepEqual(moved.members.map(member => [member.id, member.role]), [['mia', 'member'], ['alex', 'organizer'], ['ben', 'member'], ['yuki', 'member']])
  assert.equal(moved.trip.organizerId, 'alex')
  assert.equal(moved.trip.creatorId, 'mia', 'the creator is history and does not change')
  await api.refused('mia', { kind: 'rotate_invite' }, 403, 'ORGANIZER_ONLY')
  await api.ok('alex', { kind: 'rotate_invite' })
  // The list carries the organizer too, and never the invite token.
  const list = (await api.app.inject({ url: '/api/v1/trips', headers: api.as('mia') })).json<TripInfo[]>()
  assert.equal(list[0].organizerId, 'alex')
  assert.equal(list[0].inviteToken, undefined)
  // The old organizer can now leave; the new one cannot until they hand the role on.
  assert.equal((await api.send('mia', { kind: 'leave_trip' })).statusCode, 200)
  await api.refused('alex', { kind: 'leave_trip' }, 409, 'ORGANIZER_MUST_TRANSFER')
})

test('the apply policy: a trip stored with organizer behaves like anyone (the group is one actor), and the setting is still the organizer’s to change', async t => {
  const api = demo(t)
  assert.equal((await api.ok('mia', { kind: 'update_trip', applyPolicy: 'organizer' })).trip.applyPolicy, 'organizer')
  // Any member applies or keeps the original, whatever the policy says.
  const applied = await api.ok('alex', { kind: 'decide', proposalId: 'p7', action: 'apply' })
  assert.equal(applied.accepted?.version, 2)
  // A member's own change is applied at once, too, and any member may keep the original of a draft.
  const manual = await api.send('alex', { kind: 'plan', base: { planVersion: 2, memoryRevision: 4 }, request: { kind: 'manual', changes: [
    { kind: 'retime_day', date: '2026-11-21', departAt: '2026-11-21T09:00:00+08:00' }] } })
  assert.equal(manual.statusCode, 202, manual.body)
  assert.equal((await api.view('alex')).accepted?.version, 3)
  // Back to anyone.
  await api.ok('mia', { kind: 'update_trip', applyPolicy: 'anyone' })
  const view = await api.view()
  assert.equal(view.trip.applyPolicy, 'anyone')
  // A bad value is refused, and so is changing it together with other fields by a member.
  await api.refused('mia', { kind: 'update_trip', applyPolicy: 'nobody' }, 422, 'INVALID_INPUT')
  await api.refused('alex', { kind: 'update_trip', name: 'x', applyPolicy: 'organizer' }, 403, 'ORGANIZER_ONLY')
  assert.equal((await api.view()).trip.name, 'Taipei Fall Trip', 'a refused command changes none of its fields')
})

test('leave_trip and remove_member: the trip disappears for them, the history stays, and their confirmation is withdrawn', async t => {
  const api = demo(t)
  assert.equal((await api.send('ben', { kind: 'confirm', planVersion: 1 })).statusCode, 200)
  assert.equal((await api.send('yuki', { kind: 'confirm', planVersion: 1 })).statusCode, 200)
  assert.deepEqual((await api.view()).accepted?.confirmedBy.sort(), ['ben', 'yuki'])

  await api.refused('mia', { kind: 'remove_member', memberId: 'mia' }, 422, 'INVALID_INPUT')
  await api.refused('mia', { kind: 'remove_member', memberId: 'nobody' }, 404, 'NOT_FOUND')
  const removed = await api.ok('mia', { kind: 'remove_member', memberId: 'ben' })
  assert.deepEqual(removed.members.map(member => member.id), ['mia', 'alex', 'yuki'])
  assert.deepEqual(removed.formerMembers, [{ id: 'ben', name: 'Ben' }])
  assert.deepEqual(removed.accepted?.confirmedBy, ['yuki'])
  // Votes, poll votes, notes and the split group still name him; the name resolves through formerMembers.
  assert.ok(removed.memory.candidates.find(candidate => candidate.id === 'memorial')!.votes.some(vote => vote.memberId === 'ben'))
  assert.ok(removed.memory.summaries[0].poll!.options.some(option => option.voterIds.includes('ben')))
  assert.ok(removed.accepted!.itinerary.days[2].split!.branches.some(branch => branch.memberIds.includes('ben')))

  // Ben no longer has the trip: not in his list, and every route and command answers 403.
  assert.deepEqual((await api.app.inject({ url: '/api/v1/trips', headers: api.as('ben') })).json(), [])
  for (const path of ['', '/chat', '/versions', '/proposals/p7']) assert.equal((await api.get('ben', path)).statusCode, 403, path)
  assert.equal((await api.send('ben', { kind: 'pause' })).statusCode, 403)
  // His session is fine for everything else.
  assert.equal((await api.app.inject({ url: '/api/v1/trips', headers: api.as('ben') })).statusCode, 200)
  // Mia's view shows the remaining members and one fewer person who must confirm.
  assert.equal((await api.view('yuki')).members.length, 3)

  // Leaving: any member, and the answer says only that they left.
  const left = await api.send('yuki', { kind: 'leave_trip' }, 'leave-1')
  assert.equal(left.statusCode, 200)
  assert.deepEqual(left.json<TripExit>(), { tripId: 'taipei', exit: 'left' })
  assert.deepEqual((await api.view('mia')).formerMembers?.map(member => member.id), ['ben', 'yuki'])
  assert.equal((await api.get('yuki')).statusCode, 403)
  // The organizer cannot leave while others remain, and the last member cannot leave at all.
  await api.refused('mia', { kind: 'leave_trip' }, 409, 'ORGANIZER_MUST_TRANSFER')
  await api.ok('mia', { kind: 'remove_member', memberId: 'alex' })
  await api.refused('mia', { kind: 'leave_trip' }, 409, 'LAST_MEMBER')
})

test('leaving needs no channel access, so a member who lost the channel can still get out', async t => {
  const db = testDatabase()
  const readable: Readable = { '9001': ['111', '222'] }
  const api = testServer(t, { db, channelAccess: fakeChannels(readable) })
  const mia = bearer(await signIn(api, 'code-111'))
  const alex = bearer(await signIn(api, 'code-222'))
  const made = await api.app.inject({ method: 'POST', url: '/api/v1/trips', headers: { ...mia, 'idempotency-key': 'c' },
    payload: { name: 'Autumn', channelId: '9001', timezone: 'Asia/Taipei', firstDate: '2026-12-10', lastDate: '2026-12-12' } })
  const { id } = made.json<TripInfo>()
  assert.equal((await api.app.inject({ method: 'POST', url: `/api/v1/trips/${id}/join`, headers: { ...alex, 'idempotency-key': 'j' }, payload: { invite: inviteFor(db, id) } })).statusCode, 200)
  readable['9001'] = ['111']
  const command = (payload: object, key: string) => api.app.inject({ method: 'POST', url: `/api/v1/trips/${id}/commands`, headers: { ...alex, 'idempotency-key': key }, payload })
  assert.equal((await command({ kind: 'pause' }, 'p')).statusCode, 403)
  assert.equal((await command({ kind: 'leave_trip' }, 'l')).statusCode, 200)
})

// ---- Invites, with people who sign in through Discord and must read the channel ----
async function discordTrip(t: TestContext) {
  const db = testDatabase()
  const readable: Readable = { '9001': ['111', '222', '333'] }
  const api = testServer(t, { db, channelAccess: fakeChannels(readable) })
  const mia = bearer(await signIn(api, 'code-111'))
  const alex = bearer(await signIn(api, 'code-222'))
  const ben = bearer(await signIn(api, 'code-333'))
  const made = await api.app.inject({ method: 'POST', url: '/api/v1/trips', headers: { ...mia, 'idempotency-key': 'c' },
    payload: { name: 'Autumn', channelId: '9001', timezone: 'Asia/Taipei', firstDate: '2026-12-10', lastDate: '2026-12-12' } })
  assert.equal(made.statusCode, 201, made.body)
  const { id } = made.json<TripInfo>()
  let n = 0
  const join = (headers: Record<string, string>, options: { invite?: string; query?: string; key?: string; body?: object } = {}) => {
    const payload = options.body ?? (options.invite ? { invite: options.invite } : undefined)
    return api.app.inject({
      method: 'POST', url: `/api/v1/trips/${id}/join${options.query ?? ''}`, headers: { ...headers, 'idempotency-key': options.key ?? 'j' + ++n },
      ...(payload && { payload }),
    })
  }
  const view = async (headers: Record<string, string>) => (await api.app.inject({ url: `/api/v1/trips/${id}`, headers })).json<TripView>()
  const command = (headers: Record<string, string>, payload: object) => api.app.inject({
    method: 'POST', url: `/api/v1/trips/${id}/commands`, headers: { ...headers, 'idempotency-key': 'x' + ++n }, payload,
  })
  return { ...api, db, readable, mia, alex, ben, id, join, view, command }
}

test('joining needs the current invite token: a bare trip id no longer opens the trip', async t => {
  const api = await discordTrip(t)
  const token = (await api.view(api.mia)).trip.inviteToken!
  assert.match(token, /^[A-Za-z0-9_-]{22}$/)
  for (const [label, response] of [
    ['no token', await api.join(api.alex)], ['wrong token', await api.join(api.alex, { invite: 'A'.repeat(22) })],
    ['malformed', await api.join(api.alex, { invite: '../x' })],
  ] as const) {
    assert.equal(response.statusCode, 403, label)
    assert.equal(response.json<ApiError>().error.code, 'INVITE_INVALID', label)
  }
  assert.equal((await api.join(api.alex, { body: { invite: 5 } })).statusCode, 422)
  assert.equal((await api.join(api.alex, { body: { invite: token, other: 1 } })).statusCode, 422)
  assert.deepEqual((await api.view(api.mia)).members.map(member => member.id), ['111'])
  // The token never reaches someone who is not a member.
  assert.equal((await api.app.inject({ url: `/api/v1/trips/${api.id}`, headers: api.alex })).statusCode, 403)

  // The token in the body or in the query both work, and the Discord channel check still applies on top of it.
  const joined = await api.join(api.alex, { query: '?invite=' + token })
  assert.equal(joined.statusCode, 200, joined.body)
  assert.equal(joined.json<TripView>().trip.inviteToken, token)
  assert.deepEqual(joined.json<TripView>().members.map(member => [member.name, member.role]), [['Mia', 'organizer'], ['alex', 'member']])
  api.readable['9001'] = ['111', '222']
  const noChannel = await api.join(api.ben, { invite: token })
  assert.equal(noChannel.statusCode, 403)
  assert.equal(noChannel.json<ApiError>().error.code, 'FORBIDDEN')
  // A member who is already in needs no token (opening an old link twice is harmless).
  assert.equal((await api.join(api.alex)).statusCode, 200)
})

test('rotate_invite replaces the token: old links stop working, members see the new one, and the page carries it', async t => {
  const api = await discordTrip(t)
  const first = (await api.view(api.mia)).trip.inviteToken!
  assert.equal((await api.join(api.alex, { invite: first })).statusCode, 200)
  assert.equal((await api.command(api.alex, { kind: 'rotate_invite' })).statusCode, 403)
  const rotated = await api.command(api.mia, { kind: 'rotate_invite' })
  assert.equal(rotated.statusCode, 200)
  const second = rotated.json<TripView>().trip.inviteToken!
  assert.notEqual(second, first)
  assert.equal((await api.view(api.alex)).trip.inviteToken, second, 'every member sees the same current token')
  const old = await api.join(api.ben, { invite: first })
  assert.equal(old.statusCode, 403)
  assert.equal(old.json<ApiError>().error.code, 'INVITE_INVALID')
  assert.equal((await api.join(api.ben, { invite: second })).statusCode, 200)

  // The trip link page and the deep link keep the token, and only token-shaped text.
  const page = await api.app.inject({ url: `/trips/${api.id}?join=1&invite=${second}` })
  assert.match(page.body, new RegExp(`href="waymark://trips/${api.id}\\?join=1&amp;invite=${second}"`))
  const bad = await api.app.inject({ url: `/trips/${api.id}?join=1&invite=%22%3E%3Cscript%3E` })
  assert.doesNotMatch(bad.body, /script|invite=/)
  assert.match(bad.body, /waymark:\/\/trips\/[^"]*\?join=1"/, 'a link without a usable token still tries to join, and is told it is no longer valid')
})

test('a removed member cannot come back with the link they had, and a member who left can use a current one', async t => {
  const api = await discordTrip(t)
  const token = (await api.view(api.mia)).trip.inviteToken!
  assert.equal((await api.join(api.alex, { invite: token, key: 'ja' })).statusCode, 200)
  assert.equal((await api.join(api.ben, { invite: token, key: 'jb' })).statusCode, 200)
  assert.equal((await api.command(api.mia, { kind: 'remove_member', memberId: '333' })).statusCode, 200)
  // Same key and token as before, and a fresh key with the old token: both refused.
  for (const key of ['jb', 'another']) {
    const again = await api.join(api.ben, { invite: token, key })
    assert.equal(again.statusCode, 403, key)
    assert.equal(again.json<ApiError>().error.code, 'INVITE_INVALID')
  }
  // The new link works if the organizer chooses to share it, and he is a member again, not a former one.
  const fresh = (await api.view(api.mia)).trip.inviteToken!
  assert.notEqual(fresh, token)
  assert.equal((await api.join(api.ben, { invite: fresh, key: 'back' })).statusCode, 200)
  assert.equal((await api.view(api.mia)).formerMembers, undefined)

  // Someone who left on their own is not locked out: the link, if it is still current, brings them back (a fresh key or the old one).
  assert.equal((await api.command(api.alex, { kind: 'leave_trip' })).statusCode, 200)
  assert.equal((await api.join(api.alex, { invite: fresh, key: 'ja' })).statusCode, 200)
})

// ---- Archive and delete ----
test('archive_trip makes the trip read-only, releases the channel, closes pending changes and cancels jobs; unarchive restores it', async t => {
  const api = demo(t)
  // A queued AI request that the archive must cancel (no module serves it here, so the job is stored by a stub handler).
  api.queue.register('plan.draft', { async run() { throw new Error('not reached') } })
  const planned = await api.send('alex', { kind: 'plan', base: { planVersion: 1, memoryRevision: 4 }, request: { kind: 'draft', instruction: 'Plan it' } })
  assert.equal(planned.statusCode, 202, planned.body)
  const jobId = planned.json<{ jobId: string }>().jobId
  assert.equal((await api.get('mia', '/jobs/' + jobId)).json<Job>().status, 'queued')

  await api.refused('alex', { kind: 'archive_trip' }, 403, 'ORGANIZER_ONLY')
  const archived = await api.ok('mia', { kind: 'archive_trip' })
  assert.equal(archived.trip.archived, true)
  assert.equal(archived.collection, 'paused')
  assert.deepEqual(archived.pending, [])
  assert.equal((await api.get('mia', '/proposals/p7')).json<Proposal>().status, 'stale')
  assert.equal((await api.get('mia', '/jobs/' + jobId)).json<Job>().status, 'cancelled')
  // The channel is free: a lookup finds no trip, and a new trip can take it.
  assert.equal(api.db.prepare('SELECT count(*) AS n FROM trips WHERE channel_id = ?').get('ch1')!.n, 0)
  assert.equal(await api.trips.forChannel({ memberId: 'mia' }, 'ch1'), null)

  // Reading still works; every write is refused, whoever asks and whatever it is.
  assert.equal((await api.view('alex')).trip.archived, true)
  const writes: object[] = [
    { kind: 'pause' }, { kind: 'collect', scope: { mode: 'history' } }, { kind: 'confirm', planVersion: 1 }, { kind: 'decide', proposalId: 'p7', action: 'apply' },
    { kind: 'update_trip', name: 'New' }, { kind: 'edit_memory', memoryRevision: 4, edit: { kind: 'vote', candidateId: 'memorial', value: 'heart' } },
    { kind: 'plan', base: { planVersion: 1, memoryRevision: 4 }, request: { kind: 'manual', changes: [{ kind: 'remove_stop', stopId: 'sLunch' }] } },
    { kind: 'plan', base: { planVersion: 1, memoryRevision: 4 }, request: { kind: 'draft' } }, { kind: 'summarize', range: { mode: 'all_earlier' } },
    { kind: 'rotate_invite' }, { kind: 'transfer_organizer', memberId: 'alex' }, { kind: 'remove_member', memberId: 'ben' },
  ]
  for (const payload of writes) {
    const response = await api.send('mia', payload)
    assert.equal(response.statusCode, 409, JSON.stringify(payload) + response.body)
    assert.equal(response.json<ApiError>().error.code, 'TRIP_ARCHIVED', JSON.stringify(payload))
  }
  // The list puts it last with the flag.
  const list = (await api.app.inject({ url: '/api/v1/trips', headers: api.as('mia') })).json<TripInfo[]>()
  assert.equal(list.at(-1)!.id, 'taipei')
  assert.equal(list.at(-1)!.archived, true)
  // Archiving twice is harmless.
  assert.equal((await api.ok('mia', { kind: 'archive_trip' })).trip.archived, true)

  // Another trip takes the channel: unarchiving is refused with a clear reason, until that trip lets go.
  api.db.prepare(`INSERT INTO trips (id, channel_id, snapshot) VALUES ('other', 'ch1', '{}')`).run()
  const blocked = await api.send('mia', { kind: 'unarchive_trip' })
  assert.equal(blocked.statusCode, 409)
  assert.equal(blocked.json<ApiError>().error.code, 'CHANNEL_ALREADY_BOUND')
  assert.match(blocked.json<ApiError>().error.message, /Another trip now uses this Discord channel/)
  assert.equal((await api.view('mia')).trip.archived, true)
  api.db.prepare(`DELETE FROM trips WHERE id = 'other'`).run()
  const back = await api.ok('mia', { kind: 'unarchive_trip' })
  assert.equal(back.trip.archived, undefined)
  assert.equal(back.collection, 'paused', 'collection stays off until the organizer resumes it')
  assert.equal(api.db.prepare('SELECT channel_id FROM trips WHERE id = ?').get('taipei')!.channel_id, 'ch1')
  assert.equal((await api.send('alex', { kind: 'confirm', planVersion: 1 })).statusCode, 200)
  assert.equal(await api.trips.forChannel({ memberId: 'mia' }, 'ch1').then(trip => trip?.id), 'taipei')
})

test('an archived trip still lets members leave and the organizer delete, and nobody can join it', async t => {
  const api = await discordTrip(t)
  const token = (await api.view(api.mia)).trip.inviteToken!
  assert.equal((await api.join(api.alex, { invite: token })).statusCode, 200)
  assert.equal((await api.command(api.mia, { kind: 'archive_trip' })).statusCode, 200)
  const late = await api.join(api.ben, { invite: token })
  assert.equal(late.statusCode, 409)
  assert.equal(late.json<ApiError>().error.code, 'TRIP_ARCHIVED')
  // The channel is free for a new trip while this one is archived.
  const next = await api.app.inject({ method: 'POST', url: '/api/v1/trips', headers: { ...api.mia, 'idempotency-key': 'again' },
    payload: { name: 'Winter', channelId: '9001', timezone: 'Asia/Taipei', firstDate: '2027-01-10', lastDate: '2027-01-12' } })
  assert.equal(next.statusCode, 201, next.body)
  assert.equal((await api.command(api.alex, { kind: 'leave_trip' })).statusCode, 200)
  // The organizer deletes the archived trip, and its link is dead for everyone.
  assert.equal((await api.command(api.mia, { kind: 'delete_trip', confirmName: 'Autumn' })).statusCode, 200)
  assert.equal((await api.join(api.alex, { invite: token })).statusCode, 404)
})

test('delete_trip needs the exact name and erases the trip and everything that belongs to it', async t => {
  const api = demo(t)
  const count = (table: string) => Number(api.db.prepare(`SELECT count(*) AS n FROM ${table} WHERE trip_id = 'taipei'`).get()!.n)
  // Give the trip rows in every table that is keyed by it.
  api.queue.register('plan.draft', { async run() { throw new Error('not reached') } })
  const planned = await api.send('alex', { kind: 'plan', base: { planVersion: 1, memoryRevision: 4 }, request: { kind: 'draft', instruction: 'Plan it' } })
  const jobId = planned.json<{ jobId: string }>().jobId
  await api.ok('mia', { kind: 'decide', proposalId: 'p7', action: 'apply' })
  api.db.prepare(`INSERT INTO memory_places (trip_id, place_id, payload) VALUES ('taipei', 'pl', '{}')`).run()
  api.db.prepare(`INSERT INTO route_options VALUES ('taipei', 'ro', 1, 's1', 's2', 'x', '{}')`).run()
  api.db.prepare(`INSERT INTO provider_attempts (trip_id, at, provider, operation, status, duration_ms) VALUES ('taipei', 1, 'openrouter', 'x', 'ok', 1)`).run()
  api.db.exec(`CREATE TABLE discord_cards (channel_id TEXT, message_id TEXT, trip_id TEXT, kind TEXT, job_id TEXT)`)
  api.db.exec(`CREATE TABLE discord_job_posts (job_id TEXT PRIMARY KEY)`)
  api.db.prepare(`INSERT INTO discord_cards VALUES ('ch1', 'm1', 'taipei', 'generate', 'jx')`).run()
  api.db.prepare(`INSERT INTO discord_job_posts VALUES ('jx'), (?), ('unrelated')`).run(jobId)
  for (const table of ['review_proposals', 'review_versions', 'review_operations', 'memory_places', 'route_options', 'provider_attempts', 'job_queue', 'discord_cards', 'trip_invites', 'chat_entries']) {
    assert.ok(count(table) > 0, table + ' has rows before the delete')
  }

  await api.refused('alex', { kind: 'delete_trip', confirmName: 'Taipei Fall Trip' }, 403, 'ORGANIZER_ONLY')
  for (const wrong of ['taipei fall trip', 'Taipei', ' ']) await api.refused('mia', { kind: 'delete_trip', confirmName: wrong }, 422, 'INVALID_INPUT')
  await api.refused('mia', { kind: 'delete_trip' }, 422, 'INVALID_INPUT')
  assert.equal((await api.get('mia')).statusCode, 200, 'refused deletes leave the trip alone')

  const deleted = await api.send('mia', { kind: 'delete_trip', confirmName: 'Taipei Fall Trip' })
  assert.equal(deleted.statusCode, 200, deleted.body)
  assert.deepEqual(deleted.json<TripExit>(), { tripId: 'taipei', exit: 'deleted' })
  for (const table of ['review_proposals', 'review_versions', 'review_operations', 'review_jobs', 'trip_operations', 'memory_collections', 'memory_sources', 'memory_places',
    'route_options', 'provider_attempts', 'job_queue', 'discord_cards', 'trip_invites', 'chat_entries']) assert.equal(count(table), 0, table)
  assert.equal(api.db.prepare('SELECT count(*) AS n FROM trips').get()!.n, 0)
  assert.deepEqual(api.db.prepare('SELECT job_id FROM discord_job_posts').all().map(row => row.job_id), ['unrelated'])
  assert.equal(api.db.prepare('SELECT count(*) AS n FROM demo_seeds').get()!.n, 0)

  // Every route now answers 404, for the former members as well.
  for (const who of ['mia', 'alex']) {
    for (const path of ['', '/chat', '/versions', '/proposals/p7', '/jobs/' + jobId, '/calendar.ics?version=1']) {
      assert.equal((await api.get(who, path)).statusCode, 404, who + path)
    }
    assert.equal((await api.send(who, { kind: 'pause' })).statusCode, 404)
  }
  assert.deepEqual((await api.app.inject({ url: '/api/v1/trips', headers: api.as('mia') })).json(), [])
  assert.equal(await api.trips.forChannel({ memberId: 'mia' }, 'ch1'), null)
  // The cancelled job's end must not bring a chat row back.
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(count('chat_entries'), 0)
})
