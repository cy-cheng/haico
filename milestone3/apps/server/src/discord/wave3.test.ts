import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import type { Actor } from '@waymark/contracts'
import { seedDemo, testDatabase } from '../db/index.js'
import { bearer, signIn, testServer } from '../http/test-support.js'
import { TripError } from '../review/service.js'
import { seedReviewDemo } from '../review/seed-proposal.js'
import { buildErrorNote } from './cards.js'
import { appOrigin, alex, channelId, demoView, setupCards, snowflake } from './card-test-support.js'
import { memoryCardStore } from './ports.js'
import { createReviewAdapter } from './review-adapter.js'
import { discordTrips, memberFor } from './server-ports.js'
import { claimTimeoutMs, createDiscordStore } from './store.js'

const mia: Actor = { memberId: 'mia' }
const alexActor: Actor = { memberId: 'alex' }
const tokens = new Map([['t', { memberId: 'mia', expiresAt: Date.now() + 3_600_000 }]])
const allow = { async read() { return {} } }

// The real trip service behind the real review adapter, as the bot wires them, with a Discord that records what it was told to show.
function world(t: TestContext) {
  const db = testDatabase()
  seedDemo(db)
  seedReviewDemo(db)
  const server = testServer(t, { db, demoSessions: tokens })
  const trips = discordTrips(db, { ...server.trips, onMessage: async () => null } as never, allow)
  const edits: unknown[] = []
  const adapter = createReviewAdapter(trips as never, {
    async editMessage(_address, message) { edits.push(message) },
    async postMessage() { return { channelId: 'ch1', messageId: snowflake() } },
    async replyPrivately(interaction) { return { channelId: interaction.channelId, messageId: snowflake() } },
    async updateReply() {},
  }, appOrigin)
  const address = { channelId: 'ch1', messageId: snowflake() }
  adapter.register({ ...address, tripId: 'taipei', proposalId: 'p7' })
  let n = 0
  const admin = (actor: Actor, command: object) => server.trips.run(actor, 'taipei', command as never, 'admin-' + ++n)
  const click = (actor: Actor, action = 'apply') => adapter.handle({ ...address, ...actor, id: snowflake(), customId: `wm:review:${action}:taipei:p7` })
  const refusal = async (promise: Promise<unknown>) => {
    try {
      await promise
    } catch (error) {
      assert.ok(error instanceof TripError, String(error))
      return { code: error.code, status: error.status, note: buildErrorNote(error).embeds[0] }
    }
    assert.fail('the click should have been refused')
  }
  return { ...server, db, trips, adapter, address, edits, admin, click, refusal }
}

test('under the organizer policy a member’s Apply click is refused with a short note, the organizer’s works, and the card says so', async t => {
  const w = world(t)
  await w.admin(mia, { kind: 'update_trip', applyPolicy: 'organizer' })
  const card = await w.adapter.refresh(alexActor, w.address)
  assert.match(card.embeds[0].footer!.text, /Only the organizer can apply/)
  const refused = await w.refusal(w.click(alexActor))
  assert.deepEqual([refused.status, refused.code, refused.note.title], [403, 'ORGANIZER_ONLY', 'Only the organizer can do this'])
  assert.match(String(refused.note.description), /organizer/)
  assert.equal((await w.refusal(w.click(alexActor, 'reject'))).code, 'ORGANIZER_ONLY')
  assert.equal((await w.trips.view(mia, 'taipei')).pending.length, 1, 'neither click changed the proposal')
  assert.equal(await w.click(mia), true)
  assert.equal((await w.trips.view(mia, 'taipei')).accepted?.version, 2)
})

test('cards of a trip that was archived, deleted or left behind answer with a short reason instead of acting', async t => {
  const w = world(t)
  // Removed: Ben has no membership any more, so the trip refuses him by name.
  await w.admin(mia, { kind: 'remove_member', memberId: 'ben' })
  const removed = await w.refusal(w.click({ memberId: 'ben' }))
  assert.deepEqual([removed.status, removed.code], [403, 'FORBIDDEN'])
  assert.match(String(removed.note.description), /not a member/)

  // Archived: the channel is free, so the card's trip is no longer the channel's trip, and the click says why.
  await w.admin(mia, { kind: 'archive_trip' })
  const archived = await w.refusal(w.click(alexActor))
  assert.deepEqual([archived.status, archived.code, archived.note.title], [409, 'TRIP_ARCHIVED', 'This trip is archived'])
  assert.match(String(archived.note.description), /archived/)
  assert.equal((await w.trips.view(mia, 'taipei')).pending.length, 0)
  // An archived trip's refresh answers the same way; a person who was removed hears it too.
  assert.equal((await w.refusal(w.adapter.refresh(alexActor, w.address))).code, 'TRIP_ARCHIVED')
  assert.equal((await w.refusal(w.click({ memberId: 'ben' }))).code, 'FORBIDDEN')

  // Deleted: nothing is left to find.
  await w.admin(mia, { kind: 'delete_trip', confirmName: 'Taipei Fall Trip' })
  const deleted = await w.refusal(w.click(alexActor))
  assert.deepEqual([deleted.status, deleted.code, deleted.note.title], [404, 'NOT_FOUND', 'This is no longer available'])
  assert.match(String(deleted.note.description), /deleted/)
})

test('the same reasons reach the other cards, and mentions and clicks from someone no longer in the trip are turned away at the door', async t => {
  const store = memoryCardStore()
  const k = setupCards(demoView(), { store })
  const at = { channelId, messageId: snowflake() }
  await store.save({ ...at, tripId: 'taipei', actorId: 'mia', kind: 'place', candidateId: 'tamsui' })
  const click = () => k.cards.handle(k.click(alex, 'wm:place:heart:taipei:tamsui', at))
  const archivedView = { ...demoView(), trip: { ...demoView().trip, archived: true } }
  const port = k.trips.port as unknown as { forChannel: unknown; view: unknown }
  port.forChannel = async () => null
  port.view = async () => structuredClone(archivedView)
  await assert.rejects(click(), (error: TripError) => error.code === 'TRIP_ARCHIVED' && /archived/.test(buildErrorNote(error).embeds[0].description ?? ''))
  port.view = async () => { throw new TripError(404, 'NOT_FOUND', 'No such trip.') }
  await assert.rejects(click(), (error: TripError) => error.code === 'NOT_FOUND' && /deleted/.test(error.message))
  port.view = async () => { throw new TripError(403, 'FORBIDDEN', 'You cannot read this trip.') }
  await assert.rejects(click(), (error: TripError) => error.code === 'FORBIDDEN' && /no longer a member/.test(error.message))

  // The gateway resolves the clicker before any card sees the click: a removed member is nobody there, and an archived or deleted trip's
  // channel has no trip, so it is free for a new one.
  const db = testDatabase()
  seedDemo(db)
  const server = testServer(t, { db, demoSessions: tokens })
  db.prepare(`UPDATE trips SET snapshot = json_set(snapshot, '$.members', json('[{"id":"111","name":"Mia"},{"id":"222","name":"Alex"}]'), '$.trip.creatorId', '111', '$.trip.organizerId', '111') WHERE id = 'taipei'`).run()
  const resolve = memberFor(db)
  assert.equal(resolve('222', 'ch1'), '222')
  await server.trips.run({ memberId: '111' }, 'taipei', { kind: 'remove_member', memberId: '222' } as never, 'r')
  assert.equal(resolve('222', 'ch1'), null, 'a removed member is turned away with the "Not a Waymark member" note')
  assert.equal(resolve('111', 'ch1'), '111')
  await server.trips.run({ memberId: '111' }, 'taipei', { kind: 'archive_trip' } as never, 'a')
  assert.equal(resolve('222', 'ch1'), '222', 'the channel has no trip now, so the bot offers to create one')
  assert.equal(await server.trips.forChannel({ memberId: '111' }, 'ch1'), null)
})

test('the welcome claim is given once per trip and channel, survives a restart, and can be taken over only from a crashed claim', () => {
  const db = testDatabase()
  let clock = 1_000
  const store = createDiscordStore(db, () => clock)
  assert.equal(store.claimWelcome('t1', 'c1'), true)
  assert.equal(store.claimWelcome('t1', 'c1'), false, 'a second caller is turned away while the first posts')
  store.releaseWelcome('t1', 'c1')
  assert.equal(store.claimWelcome('t1', 'c1'), true, 'a failed post gives the claim back')
  store.markWelcomed('t1', 'c1')
  assert.deepEqual(store.unwelcomed(['t1', 't2']), ['t2'])
  // A new process over the same database: the posted welcome stays posted, and releasing it does nothing.
  const restarted = createDiscordStore(db, () => clock)
  assert.equal(restarted.claimWelcome('t1', 'c1'), false)
  restarted.releaseWelcome('t1', 'c1')
  assert.equal(restarted.claimWelcome('t1', 'c1'), false)
  assert.deepEqual(restarted.unwelcomed(['t1']), [])
  // A claim whose poster died is taken over after the timeout, not before.
  assert.equal(restarted.claimWelcome('t2', 'c2'), true)
  clock += claimTimeoutMs - 1
  assert.equal(restarted.claimWelcome('t2', 'c2'), false)
  clock += 2
  assert.equal(restarted.claimWelcome('t2', 'c2'), true)
  // Another trip on the same channel (the first was deleted) is its own link.
  assert.equal(restarted.claimWelcome('t3', 'c2'), true)
})

test('trips that exist when the welcome table first appears are not welcomed on the next start', () => {
  const db = testDatabase()
  seedDemo(db)
  const existing = db.prepare('SELECT id FROM trips').all().map(row => String(row.id))
  assert.ok(existing.length > 0)
  const store = createDiscordStore(db)
  assert.deepEqual(store.unwelcomed(existing), [], 'a deploy does not post a welcome into channels already in use')
  assert.deepEqual(store.unwelcomed(['new-trip']), ['new-trip'], 'a trip linked later is still welcomed')
})

test('a link hook that throws never fails the trip creation, and every hook hears about the new trip', async t => {
  const server = testServer(t, { channelAccess: { async read() { return { name: 'trip-chat' } } } })
  const heard: { tripId: string; channelId: string }[] = []
  server.linkHooks.add(async () => { throw new Error('Missing Access') })
  server.linkHooks.add(async event => { heard.push(event) })
  const errors: unknown[][] = []
  const original = console.error
  console.error = (...args: unknown[]) => { errors.push(args) }
  try {
    const session = await signIn(server, 'code-111')
    const made = await server.app.inject({
      method: 'POST', url: '/api/v1/trips', headers: { ...bearer(session), 'idempotency-key': 'k1' },
      payload: { name: 'Hook Trip', channelId: '555', timezone: 'Asia/Taipei', firstDate: '2026-11-20', lastDate: '2026-11-22' },
    })
    assert.equal(made.statusCode, 201, made.body)
    await new Promise(resolve => setTimeout(resolve, 20))
    assert.deepEqual(heard, [{ tripId: made.json<{ id: string }>().id, channelId: '555' }])
    assert.ok(errors.some(args => /link hook failed/.test(String(args[0]))))
  } finally {
    console.error = original
  }
})
