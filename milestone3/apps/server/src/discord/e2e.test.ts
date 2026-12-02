import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { test, type TestContext } from 'node:test'
import type { DatabaseSync } from 'node:sqlite'
import type { Client } from 'discord.js'
import type { MobileSession, ModelPort, Place, TripView } from '@waymark/contracts'
import { testDatabase, readTrip } from '../db/index.js'
import { buildServer } from '../http/server.js'
import { bearer, fakeChannels, fakeDiscord, inviteFor, signIn, testConfig, type Readable } from '../http/test-support.js'
import { JobQueue } from '../jobs/queue.js'
import { createMemoryService, type MemoryAdapters } from '../memory/index.js'
import { registerPlanner } from '../planner/index.js'
import { venueField } from './cards.js'
import { snowflakeAt } from './server-ports.js'
import { connectDiscord, type DiscordConnection } from './wire.js'

// The whole Discord path against the real server, with no Discord, model or Google behind it: a fake discord.js client (messages and
// clicks go in, posted and edited messages come out), a scripted model and a scripted Places. The database survives "restarts".

const botId = '900000000000000001'
const guildId = '800000000000000001'
const channelId = '700000000000000001'
const mia = '111'
const alex = '222'
const ben = '333'
const log: unknown[] = []
// Whether the scripted summary also proposes a direction poll.
let summaryPoll: boolean | 'cjk' = true

type Posted = { id: string; body: any }

let counter = 0
const fresh = () => String(BigInt(snowflakeAt(Date.now())) + BigInt(++counter))
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

const tamsui: Place = { id: 'ChIJkf3MYFilQjQRxSE-z1AbDKQ', name: 'Tamsui Old Street', coordinates: { lat: 25.1689, lng: 121.4441 }, city: 'New Taipei', address: 'Tamsui District, New Taipei' }
const riversideNewTaipei: Place = { id: 'place-riverside-newtaipei', name: 'Riverside café', coordinates: { lat: 25.1675, lng: 121.4430 }, city: 'New Taipei', address: 'Danshui Riverside, New Taipei' }
// Two beef noodle shops next to each other on Yongkang Street.
const yongkangBeef: Place = { id: 'place-yongkang-beef', name: '永康牛肉麵', coordinates: { lat: 25.0325, lng: 121.5297 }, city: 'Taipei', address: 'No. 17, Lane 31, Jinshan S. Rd, Taipei', photo: 'places/place-yongkang-beef/photos/photo-0000000001' }
const yongkangBeefNext: Place = { id: 'place-yongkang-beef-2', name: '永康街牛肉麵館', coordinates: { lat: 25.0327, lng: 121.5299 }, city: 'Taipei', address: 'Yongkang St, Taipei' }
const yongkangPark: Place = { id: 'place-yongkang-park', name: '永康公園', coordinates: { lat: 25.0328, lng: 121.5300 }, city: 'Taipei' }
const riversideTaipei: Place = { id: 'place-riverside-taipei', name: 'Riverside café', coordinates: null, city: 'Taipei', address: 'Kita Ward, Taipei' }

// ---------------------------------------------------------------- the scripted outside world

function world() {
  const downloads: string[] = []
  const seenImages: string[][] = []
  const model: ModelPort = {
    async generate(input) {
      const id = /Message ID: (\d+)/.exec(input.text)?.[1] ?? ''
      switch (input.task) {
        case 'extract': {
          seenImages.push(input.images ?? [])
          const mentions = /tamsui/i.test(input.text) ? [{ label: 'Tamsui Old Street', city: 'New Taipei', sourceIds: [id] }]
            : /riverside/i.test(input.text) ? [{ label: 'Riverside café', city: null, sourceIds: [id] }] : []
          return { mentions }
        }
        case 'ground': {
          // Two cafés of one name in two cities, and nothing to choose by: left to the group. Branches next to each other: the first.
          const { results } = JSON.parse(input.text) as { results: { placeId: string }[] }
          if (results.some(result => result.placeId === riversideTaipei.id)) return { placeId: null }
          return { placeId: results[0]?.placeId ?? null }
        }
        case 'interpret': {
          const request = /^Request \(from a member\): (.*)$/m.exec(input.text)?.[1] ?? ''
          const saved = JSON.parse(/^savedPlaces: (.*)$/m.exec(input.text)?.[1] ?? '[]') as { id: string; name: string }[]
          const none = { places: [], targetId: null, instruction: null, answer: null }
          if (/^change /i.test(request)) {
            const target = saved.find(place => request.includes(place.name))
            return { ...none, action: 'change_place', targetId: target?.id ?? null, places: [{ label: '牛肉麵', city: null, near: '永康公園', note: null }] }
          }
          if (/^plan /i.test(request)) return { ...none, action: 'plan', instruction: request }
          if (/^remove /i.test(request)) {
            const target = saved.find(place => request.includes(place.name.slice(0, 4)))
            return { ...none, action: 'remove_place', targetId: target?.id ?? null }
          }
          if (/牛肉麵/.test(request)) {
            return { ...none, action: 'save_places', places: [{ label: '永康街牛肉麵', city: null, near: null, note: '紅燒牛肉麵很有名' }] }
          }
          if (/牛店/.test(request)) return { ...none, action: 'save_places', places: [{ label: '牛店', city: null, near: null, note: null }] }
          if (/start|catch up/i.test(request)) return { ...none, action: 'collect' }
          if (/summar/i.test(request)) return { ...none, action: 'summarize' }
          if (/[?？]$/.test(request)) return { ...none, action: 'question', answer: 'The trip runs from 2026-11-20 to 2026-11-22.' }
          return { ...none, action: 'other' }
        }
        case 'summarize': {
          const ids = [...input.text.matchAll(/^\[(\d+)\]/gm)].map(match => match[1])
          return {
            notes: [
              { state: 'decided', text: 'Lunch at Tamsui Old Street on Day 2', sourceIds: [ids[0]] },
              { state: 'undecided', text: 'Day 2 afternoon is still open', sourceIds: [ids.at(-1)] },
            ],
            poll: summaryPoll === 'cjk' ? { question: '晚上要做什麼？', options: [{ label: '象山步道看夜景' }, { label: '士林夜市吃宵夜' }] } : summaryPoll ? { question: 'Day 2 afternoon', options: [{ label: 'Stroll in Dadaocheng' }, { label: 'Fisherman\'s Wharf' }] } : null,
          }
        }
        default: throw new Error('Unexpected model task ' + input.task)
      }
    },
  }
  const search = async (_tripId: string, query: string): Promise<Place[]> =>
    /danshui/i.test(query) ? [riversideNewTaipei] : /tamsui/i.test(query) ? [tamsui] : /riverside/i.test(query) ? [riversideNewTaipei, riversideTaipei]
      : /牛肉麵/.test(query) ? [yongkangBeef, yongkangBeefNext] : []
  const photos: string[] = []
  const adapters: MemoryAdapters = {
    model: () => model,
    places: () => ({
      searchPlaces: search, facts: async placeId => ({ placeId, openingIntervals: null }),
      // The landmark, then what is around it.
      searchNear: async (tripId, query) => /永康公園/.test(query) ? [yongkangPark] : search(tripId, query),
      photoUrl: async photo => { photos.push(photo); return 'https://lh3.googleusercontent.com/beef-noodles' },
    }),
    transcription: () => ({ transcribe: async ({ sourceId }) => ({ text: 'Saving this riverside cafe for later', sourceId }) }),
    media: async url => { downloads.push(url); return Uint8Array.of(1, 2, 3) },
  }
  return { adapters, downloads, seenImages, photos }
}

// A plan the "model" drafts from the trip as it stands: lunch at the one resolved place on Day 2.
function planningModel(db: DatabaseSync): ModelPort {
  return {
    async generate(input) {
      const view = readTrip(db, String(db.prepare('SELECT id FROM trips').get()!.id))!
      const place = view.memory.candidates.find(candidate => candidate.label === 'Tamsui Old Street')!
      // A revision starts the second day later; everything else stays as drafted.
      if (input.task === 'revise') {
        return {
          kind: 'patch', days: [], question: null, options: [], reason: null, warnings: [], sourceIds: [place.sourceIds[0]],
          changes: [{ kind: 'retime_day', date: '2026-11-21', candidateId: null, stopId: null, start: null, end: null,
            departAt: '2026-11-21T10:00:00+08:00', stopIds: null }],
        }
      }
      const day = (date: string, stops: unknown[]) => ({ date, departAt: `${date}T09:00:00+08:00`, stops, split: null })
      return {
        kind: 'drafted', changes: [], question: null, options: [], reason: null, warnings: [], sourceIds: [place.sourceIds[0]],
        days: [day('2026-11-20', []), day('2026-11-21', [{
          candidateId: place.id, start: '2026-11-21T12:00:00+08:00', end: '2026-11-21T13:00:00+08:00', sourceIds: [place.sourceIds[0]],
        }]), day('2026-11-22', [])],
      }
    },
  }
}

// ---------------------------------------------------------------- the fake discord.js client

// `shared` is what the channel holds. A restarted bot gets a new client over the same channel, so the old cards are still there.
// `history` holds what members wrote, as the raw discord.js messages `channel.messages.fetch` returns (newest first on the wire).
type Channel = { messages: Map<string, Posted>; order: string[]; history: any[] }
const newChannel = (): Channel => ({ messages: new Map(), order: [], history: [] })

function fakeClient({ messages, order, history }: Channel) {
  const channel = {
    id: channelId, guildId, isTextBased: () => true, isSendable: () => true,
    async send(body: any) {
      const id = fresh()
      messages.set(id, { id, body })
      order.push(id)
      return { id, channelId }
    },
    messages: {
      async edit(id: string, body: any) { messages.get(id)!.body = body },
      async fetch(options: { limit: number; before?: string }) {
        fetches.push(options)
        const found = history.filter(message => !options.before || BigInt(message.id) < BigInt(options.before))
          .sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? 1 : -1)).slice(0, options.limit)
        return new Map(found.map(message => [message.id, message]))
      },
    },
  }
  const fetches: { limit: number; before?: string }[] = []
  const emitter = new EventEmitter() as EventEmitter & { user: { id: string; tag: string }; channels: unknown; destroyed: boolean; destroy(): Promise<void> }
  emitter.user = { id: botId, tag: 'Waymark#0001' }
  emitter.channels = { async fetch() { return channel } }
  emitter.destroyed = false
  emitter.destroy = async () => { emitter.destroyed = true }
  const posted = () => order.map(id => messages.get(id)!)
  return { client: emitter as unknown as Client, emitter, messages, posted, fetches }
}

type Fake = ReturnType<typeof fakeClient>

const title = (message: Posted) => message.body.embeds?.[0]?.title as string | undefined
const rows = (message: { body: any }): any[] => (message.body.components ?? []).flatMap((row: any) => row.components)
const buttonOf = (message: { body: any }, match: string | RegExp): any => {
  const found = rows(message).find(item => typeof match === 'string' ? item.label === match || item.custom_id === match
    : match.test(item.label ?? '') || match.test(item.custom_id ?? ''))
  assert.ok(found, `no button ${String(match)} on "${title(message as Posted)}"`)
  return found
}

// A discord.js interaction reduced to what the transport touches. Replies are kept with their message ID so a private message's
// own buttons can be pressed later.
function interaction(kind: 'button' | 'modal', customId: string, at: { channelId: string; messageId: string }, userId: string, fields: Record<string, string> = {}) {
  const replies: Posted[] = []
  const modals: any[] = []
  const reply = (body: any) => {
    const sent = { id: fresh(), body }
    replies.push(sent)
    return { id: sent.id, channelId: at.channelId }
  }
  const raw = {
    id: fresh(), customId, channelId: at.channelId, guildId, user: { id: userId }, message: { id: at.messageId },
    isButton: () => kind === 'button', isModalSubmit: () => kind === 'modal', isFromMessage: () => kind === 'modal',
    fields: { fields: new Map(Object.entries(fields).map(([key, value]) => [key, { value }])) },
    async deferUpdate() {}, async deferReply() {}, async deleteReply() {},
    async reply(body: any) { reply(body) }, async fetchReply() { return { id: replies.at(-1)!.id, channelId: at.channelId } },
    async followUp(body: any) { return reply(body) }, async editReply(body: any) { return reply(body) },
    async update(body: any) { replies.push({ id: at.messageId, body }) }, async showModal(body: any) { modals.push(body) },
  }
  return { raw, replies, modals }
}

// ---------------------------------------------------------------- one run of the server with the bot on it

type Boot = Awaited<ReturnType<typeof boot>>

async function boot(db: DatabaseSync, readable: Readable, outside: ReturnType<typeof world>, discord: Channel, pollIntervalMs = 0) {
  const queue = new JobQueue(db, { onError: error => log.push(error) })
  const memory = createMemoryService({ db, queue, adapters: outside.adapters })
  memory.register()
  const channelAccess = fakeChannels(readable)
  const config = testConfig({ discord: { clientId: 'client-id', clientSecret: 'client-secret', botToken: 'test-bot-token' } })
  const server = buildServer(db, { config, fetch: fakeDiscord(), channelAccess, queue, memory })
  // The planner is registered the way index.ts does, with a scripted planning model.
  registerPlanner(queue, { db, services: { model: planningModel(db) } })
  const fake = fakeClient(discord)
  const connection: DiscordConnection = await connectDiscord({
    db, server, config, channelAccess, client: fake.client, pollIntervalMs, log: (message, error) => log.push([message, error]),
  })
  await connection.reconciled
  return { db, queue, server, fake, connection, readable }
}

async function stop(run: Boot) {
  await run.connection.close()
  await run.queue.stop()
  await run.server.app.close()
}

function driver(run: () => Boot, discord: Channel) {
  const settle = async () => {
    await run().queue.drain()
    await run().connection.idle()
    await run().queue.drain()
    await run().connection.idle()
  }
  const raw = (userId: string, content: string, extra: Record<string, unknown> = {}) => {
    const id = fresh()
    return {
      id, channelId, guildId, content, url: `https://discord.com/channels/${guildId}/${channelId}/${id}`, createdTimestamp: Date.now(), system: false,
      author: { id: userId, bot: false }, reference: null, attachments: new Map(), embeds: [], ...extra,
    }
  }
  async function say(userId: string, content: string, extra: Record<string, unknown> = {}) {
    const message = raw(userId, content, extra)
    discord.history.push(message)
    run().fake.emitter.emit('messageCreate', message)
    await run().connection.idle()
    return message.id
  }
  // A message the bot never sees live: it was posted before the bot looked, or while it was down.
  function sayQuietly(userId: string, content: string, extra: Record<string, unknown> = {}) {
    const message = raw(userId, content, extra)
    discord.history.push(message)
    return message.id
  }
  const edit = async (id: string, changes: Record<string, unknown>) => {
    const message = discord.history.find(item => item.id === id)
    Object.assign(message, changes)
    run().fake.emitter.emit('messageUpdate', {}, message)
    await run().connection.idle()
  }
  const remove = async (...ids: string[]) => {
    for (const id of ids) discord.history.splice(discord.history.findIndex(item => item.id === id), 1)
    if (ids.length === 1) run().fake.emitter.emit('messageDelete', { id: ids[0], channelId })
    else run().fake.emitter.emit('messageDeleteBulk', new Map(ids.map(id => [id, { id, channelId }])), { id: channelId })
    await run().connection.idle()
  }
  async function press(userId: string, message: { id: string; body: any }, match: string | RegExp, fields?: Record<string, string>) {
    const button = buttonOf(message, match)
    const click = interaction(fields ? 'modal' : 'button', button.custom_id, { channelId, messageId: message.id }, userId, fields)
    run().fake.emitter.emit('interactionCreate', click.raw)
    await run().connection.idle()
    return click
  }
  const latest = (wanted: string | RegExp) => {
    const found = run().fake.posted().filter(message => typeof wanted === 'string' ? title(message) === wanted : wanted.test(title(message) ?? ''))
    assert.ok(found.length, `no card titled ${String(wanted)}; have ${run().fake.posted().map(title).join(' | ')}`)
    return found.at(-1)!
  }
  return { settle, say, sayQuietly, edit, remove, press, latest }
}

// ---------------------------------------------------------------- the test

test('Discord end to end: collect, import, vote, resolve, summarize, plan, review, confirm, download, restart', async (t: TestContext) => {
  log.length = 0
  const db = testDatabase()
  const readable: Readable = { [channelId]: [mia, alex, ben] }
  const outside = world()
  const discord = newChannel()
  let current = await boot(db, readable, outside, discord)
  t.after(async () => { await stop(current).catch(() => undefined); db.close() })
  const bot = driver(() => current, discord)

  // The trip is made in the app, as a member would: sign in, create it for the channel, the others join.
  const sessions: Record<string, MobileSession> = {}
  for (const [user, code] of [[mia, 'code-111'], [alex, 'code-222'], [ben, 'code-333']]) sessions[user] = await signIn(current.server, code)
  const made = await current.server.app.inject({
    method: 'POST', url: '/api/v1/trips', headers: { ...bearer(sessions[mia]), 'idempotency-key': 'create' },
    payload: { name: 'Taipei Fall Trip', channelId, timezone: 'Asia/Taipei', firstDate: '2026-11-20', lastDate: '2026-11-22' },
  })
  assert.equal(made.statusCode, 201, made.body)
  const tripId = made.json<{ id: string }>().id
  for (const user of [alex, ben]) {
    const joined = await current.server.app.inject({ method: 'POST', url: `/api/v1/trips/${tripId}/join`, headers: { ...bearer(sessions[user]), 'idempotency-key': 'join' }, payload: { invite: inviteFor(db, tripId) } })
    assert.equal(joined.statusCode, 200, joined.body)
  }
  // What the app would read, through the HTTP API.
  const http = async (user = mia): Promise<TripView> =>
    (await current.server.app.inject({ url: `/api/v1/trips/${tripId}`, headers: bearer(sessions[user]) })).json<TripView>()

  // ---- Before a scope is chosen nothing is collected, and audio is not downloaded.
  await bot.say(ben, '', { attachments: new Map([['a', { url: 'https://cdn.discordapp.com/attachments/1/early.ogg', contentType: 'audio/ogg' }]]) })
  await bot.settle()
  assert.equal((await http()).memory.sources.length, 0)
  assert.deepEqual(outside.downloads, [])

  // A mention opens #18; "From now on" starts collecting.
  await bot.say(mia, `<@${botId}> let's start`)
  const picked = await bot.press(mia, bot.latest('Which messages should I read?'), /^From now on/)
  assert.deepEqual(picked.replies, [])
  assert.equal(title(bot.latest(/From now on/)), '✓ From now on')
  const collecting = await http()
  assert.equal(collecting.collection, 'active')
  assert.deepEqual(collecting.scope, { mode: 'from_now' })

  // A message from before the scope is not collected, and nor is its audio downloaded.
  const old = Date.now() - 3_600_000
  await bot.say(ben, 'Old plan: Tamsui Old Street', { createdTimestamp: old })
  await bot.settle()
  assert.equal((await http()).memory.sources.length, 0)

  // ---- Scenario 1: Mia shares a Reel about Tamsui. The import runs, #11 appears, Alex votes with a button.
  const reel = 'https://www.instagram.com/reel/C9x2kQ/'
  const shared = await bot.say(mia, `Lunch at Tamsui Old Street on Day 2? ${reel}`, {
    attachments: new Map([['p', { url: 'https://cdn.discordapp.com/attachments/1/market.png', contentType: 'image/png' }]]),
    embeds: [{ url: reel, author: { name: 'taipei.eats' }, thumbnail: { url: 'https://img.example.test/t.jpg' } }],
  })
  await bot.settle()
  let view = await http()
  const tamsuiCandidate = view.memory.candidates.find(candidate => candidate.label === 'Tamsui Old Street')!
  assert.equal(tamsuiCandidate.state, 'resolved')
  assert.equal(tamsuiCandidate.place?.id, 'ChIJkf3MYFilQjQRxSE-z1AbDKQ')
  assert.deepEqual(tamsuiCandidate.sourceIds, [shared])
  assert.equal(view.memory.sources.find(source => source.id === shared)?.importState?.status, 'imported')
  assert.deepEqual(outside.seenImages[0], ['https://cdn.discordapp.com/attachments/1/market.png'])
  const placeCard = bot.latest('Tamsui Old Street')
  assert.match(placeCard.body.embeds[0].description, /taipei\.eats/)

  const heart = `wm:place:heart:${tripId}:${tamsuiCandidate.id}`
  const voted = await bot.press(alex, placeCard, heart)
  assert.deepEqual(voted.replies, [])
  // Ben reads it through the HTTP API: the vote is visible there.
  assert.deepEqual((await http(ben)).memory.candidates.find(candidate => candidate.id === tamsuiCandidate.id)!.votes, [{ memberId: alex, value: 'heart' }])
  assert.equal(buttonOf(placeCard, heart).label, '1')

  // A second share of the same place adds a source and redraws #11; it does not post another card.
  const postedBefore = discord.order.length
  const second = await bot.say(ben, 'Yes! Tamsui Old Street is a must')
  await bot.settle()
  assert.deepEqual((await http()).memory.candidates.find(candidate => candidate.label === 'Tamsui Old Street')!.sourceIds, [shared, second])
  assert.equal(discord.order.length, postedBefore)

  // ---- Scenario 1 (Ben): a voice note about a riverside cafe. Waymark cannot tell which one and asks (#22).
  const voice = await bot.say(ben, '', { attachments: new Map([['v', { url: 'https://cdn.discordapp.com/attachments/1/voice.ogg', contentType: 'audio/ogg' }]]) })
  await bot.settle()
  assert.deepEqual(outside.downloads, ['https://cdn.discordapp.com/attachments/1/voice.ogg'], 'the audio is downloaded once, inside the scope')
  view = await http()
  const riverside = view.memory.candidates.find(candidate => candidate.label === 'Riverside café')!
  assert.equal(riverside.state, 'unresolved')
  assert.equal(view.memory.sources.find(source => source.id === voice)?.importState?.status, 'needs_details')
  const needs = bot.latest('Needs details')
  const opened = await bot.press(ben, needs, 'Add place')
  assert.equal(opened.modals.length, 1, 'Add place opens a dialog')
  const submit = interaction('modal', `wm:clarify:find:${tripId}:${riverside.id}`, { channelId, messageId: needs.id }, ben, { [venueField]: 'Riverside café Danshui' })
  current.fake.emitter.emit('interactionCreate', submit.raw)
  await current.connection.idle()
  assert.equal(title(needs), '✓ Clarified')
  await bot.press(ben, needs, 'Add to shortlist')
  view = await http()
  const resolved = view.memory.candidates.find(candidate => candidate.id === riverside.id)!
  assert.equal(resolved.state, 'resolved')
  assert.equal(resolved.place?.id, 'place-riverside-newtaipei')
  assert.deepEqual(resolved.sourceIds, [voice], 'the original share stays attached')
  assert.match(title(needs)!, /Riverside café · added to shortlist/)

  // ---- Scenario 2: a summary. #12 and its direction poll appear under the chooser when the job ends.
  await bot.say(alex, 'What about the afternoon of Day 2?')
  await bot.say(mia, `<@${botId}>`)
  const chooser = bot.latest('Summarize messages')
  await bot.press(mia, chooser, 'All earlier')
  assert.match(title(chooser)!, /Summarizing/)
  await bot.settle()
  assert.match(title(chooser)!, /Summarized/)
  const summaryCard = bot.latest('Discussion summary')
  const poll = bot.latest('Day 2 afternoon')
  assert.ok(buttonOf(summaryCard, 'Generate plan'))
  view = await http()
  assert.equal(view.memory.summaries.length, 1)
  const dadaocheng = view.memory.summaries[0].poll!.options[0]
  await bot.press(alex, poll, `wm:poll:vote:${tripId}:${dadaocheng.id}`)
  assert.deepEqual((await http()).memory.summaries[0].poll!.options[0].voterIds, [alex])

  // A summary started from the app (no chooser) is announced by the job event alone, and only once.
  const posts = discord.order.length
  const appSummary = await current.server.app.inject({
    method: 'POST', url: `/api/v1/trips/${tripId}/commands`, headers: { ...bearer(sessions[mia]), 'idempotency-key': 'app-summary' },
    payload: { kind: 'summarize', range: { mode: 'all_earlier' } },
  })
  assert.equal(appSummary.statusCode, 202, appSummary.body)
  await bot.settle()
  assert.equal(discord.order.length, posts + 2, 'one #12 and one poll message')
  await bot.settle()
  assert.equal(discord.order.length, posts + 2)

  // ---- Generate plan: #19 works on its job; when the job ends #19 shows the draft and #20 is posted.
  const generate = await bot.press(mia, summaryCard, 'Generate plan')
  assert.deepEqual(generate.replies, [])
  const working = bot.latest('Working')
  await bot.settle()
  assert.equal(title(working), 'Draft itinerary')
  const proposalCard = bot.latest(/^Change proposal/)
  assert.ok(buttonOf(proposalCard, 'Apply'))
  assert.equal((await http()).pending.length, 1)

  // Apply, Confirm version (posts #21), Confirm.
  await bot.press(alex, proposalCard, 'Apply')
  assert.equal((await http()).accepted?.version, 1)
  await bot.press(alex, bot.latest(/^✓ Applied/), 'Confirm version')
  const versionCard = bot.latest('Itinerary v1')
  assert.deepEqual((await http()).accepted?.confirmedBy, [alex])
  await bot.press(mia, versionCard, 'Confirm')
  assert.deepEqual((await http()).accepted?.confirmedBy, [alex, mia])

  // Save & finish opens a private dialog. The bot restarts before anyone answers it.
  const dialog = (await bot.press(alex, versionCard, 'Save & finish')).replies[0]
  assert.equal(title(dialog), 'Save & finish?')

  // ---- Restart: a new server, queue and bot on the same database and the same channel. Every card must keep working.
  const messagesBefore = discord.order.length
  await stop(current)
  current = await boot(db, readable, outside, discord)
  await bot.settle()
  assert.equal(discord.order.length, messagesBefore, 'finished jobs are not announced a second time')
  assert.deepEqual(log, [])

  // #11 still takes votes.
  await bot.press(ben, placeCard, `wm:place:check:${tripId}:${tamsuiCandidate.id}`)
  assert.deepEqual((await http()).memory.candidates.find(candidate => candidate.id === tamsuiCandidate.id)!.votes.map(vote => [vote.memberId, vote.value]),
    [[alex, 'heart'], [ben, 'check']])

  // The Save & finish dialog survived: Save & finish pauses collection and redraws #21 as Saved.
  const save = interaction('button', buttonOf(dialog, 'Save & finish').custom_id, { channelId, messageId: dialog.id }, alex)
  current.fake.emitter.emit('interactionCreate', save.raw)
  await current.connection.idle()
  assert.equal((await http()).collection, 'paused')
  assert.equal(title(versionCard), 'Saved · collection paused')
  assert.deepEqual(rows(versionCard).map(item => item.label), ['Open in app', 'Download .ics'])

  // Download .ics answers privately with a fresh link for the person who pressed it, and the link downloads.
  const download = await bot.press(ben, versionCard, 'Download .ics')
  assert.equal(download.replies.length, 1)
  assert.equal(download.replies[0].body.flags, 64)
  const link = rows(download.replies[0]).find(item => item.url)
  assert.ok(link, 'the reply carries a link button')
  const url = new URL(link.url)
  assert.equal(url.origin, 'https://waymark.example.test')
  const file = await current.server.app.inject({ url: url.pathname + url.search })
  assert.equal(file.statusCode, 200, file.body)
  assert.match(String(file.headers['content-type']), /text\/calendar/)
  assert.match(file.body, /BEGIN:VCALENDAR[\s\S]*SUMMARY:Tamsui Old Street[\s\S]*END:VCALENDAR/)
  // The link is signed for Ben: it fails if it is changed to name someone else.
  const tampered = await current.server.app.inject({ url: url.pathname + url.search.replace(`member=${ben}`, `member=${alex}`) })
  assert.equal(tampered.statusCode, 401)
  assert.deepEqual(log, [])

  // Someone who can no longer read the channel gets 403, and nothing is written.
  readable[channelId] = [mia, ben]
  const denied = await bot.press(alex, placeCard, `wm:place:cross:${tripId}:${tamsuiCandidate.id}`)
  assert.equal(denied.replies.length, 1)
  assert.equal(title(denied.replies[0]), 'You do not have access to this')
  assert.deepEqual((await http()).memory.candidates.find(candidate => candidate.id === tamsuiCandidate.id)!.votes.map(vote => vote.memberId), [alex, ben])
  // A refusal the member was told about privately is not logged as a bot error.
  assert.deepEqual(log, [])
})

// ---------------------------------------------------------------- earlier messages, missed messages, edits and deletions

async function startTrip(t: TestContext, script?: (outside: ReturnType<typeof world>) => void, pollIntervalMs = 0) {
  log.length = 0
  const db = testDatabase()
  const readable: Readable = { [channelId]: [mia, alex, ben] }
  const outside = world()
  script?.(outside)
  const discord = newChannel()
  let current = await boot(db, readable, outside, discord, pollIntervalMs)
  t.after(async () => { await stop(current).catch(() => undefined); db.close() })
  const bot = driver(() => current, discord)
  const sessions: Record<string, MobileSession> = {}
  for (const [user, code] of [[mia, 'code-111'], [alex, 'code-222'], [ben, 'code-333']]) sessions[user] = await signIn(current.server, code)
  const made = await current.server.app.inject({
    method: 'POST', url: '/api/v1/trips', headers: { ...bearer(sessions[mia]), 'idempotency-key': 'create' },
    payload: { name: 'Taipei Fall Trip', channelId, timezone: 'Asia/Taipei', firstDate: '2026-11-20', lastDate: '2026-11-22' },
  })
  const tripId = made.json<{ id: string }>().id
  for (const user of [alex, ben]) await current.server.app.inject({ method: 'POST', url: `/api/v1/trips/${tripId}/join`, headers: { ...bearer(sessions[user]), 'idempotency-key': 'join' }, payload: { invite: inviteFor(db, tripId) } })
  const http = async (user = mia): Promise<TripView> =>
    (await current.server.app.inject({ url: `/api/v1/trips/${tripId}`, headers: bearer(sessions[user]) })).json<TripView>()
  const command = (payload: object, key: string, user = mia) => current.server.app.inject({
    method: 'POST', url: `/api/v1/trips/${tripId}/commands`, headers: { ...bearer(sessions[user]), 'idempotency-key': key }, payload,
  })
  const restart = async () => { await stop(current); current = await boot(db, readable, outside, discord, pollIntervalMs) }
  return { db, bot, http, command, tripId, discord, outside, restart, current: () => current }
}

test('Include earlier messages reads the channel back, bounded and without collecting anything twice', async t => {
  const trip = await startTrip(t)
  const { bot, http, discord } = trip
  const first = bot.sayQuietly(ben, 'Tamsui Old Street looks great')
  const second = bot.sayQuietly(alex, 'Riverside café maybe?')
  await bot.say(mia, `<@${botId}> catch up`)
  await bot.press(mia, bot.latest('Which messages should I read?'), /^Include earlier messages/)
  await bot.settle()
  let view = await http()
  assert.equal(view.collection, 'active')
  assert.deepEqual(view.scope, { mode: 'history' })
  assert.deepEqual(view.memory.sources.map(source => source.id), [first, second], 'oldest first; the mention itself and the bot cards are not messages to read')
  assert.deepEqual(view.memory.candidates.map(candidate => candidate.label).sort(), ['Riverside café', 'Tamsui Old Street'])

  // Reading the channel again returns the jobs it already has.
  const jobs = () => Number(trip.db.prepare('SELECT count(*) AS n FROM job_queue WHERE kind = ?').get('ingest')!.n)
  const before = jobs()
  await trip.current().connection.bot.backfill(channelId)
  await bot.settle()
  assert.equal(jobs(), before)
  assert.equal((await http()).memory.sources.length, 2)

  // A long channel is read at most 500 messages deep, newest first in 100-message pages, and imported oldest first.
  const many = Array.from({ length: 650 }, (_unused, n) => bot.sayQuietly(ben, 'chatter ' + n))
  discord.history.length = 0
  discord.history.push(...many.map((id, n) => ({
    id, channelId, guildId, content: 'chatter ' + n, url: 'u', createdTimestamp: Date.now(), system: false, author: { id: ben, bot: false }, reference: null, attachments: new Map(), embeds: [],
  })))
  const fetches = trip.current().fake.fetches
  fetches.length = 0
  const outcome = await trip.current().connection.bot.backfill(channelId)
  assert.deepEqual(outcome, { seen: 500, collected: 500 })
  assert.deepEqual(fetches.map(page => page.limit), [100, 100, 100, 100, 100])
  view = await http()
  assert.equal(view.memory.sources.length, 2 + 500)
  assert.ok(!view.memory.sources.some(source => source.id === many[0]), 'the oldest 150 are beyond the cap')
  assert.ok(view.memory.sources.some(source => source.id === many[649]))
})

test('a summary range reads the messages the bot never saw: From here starts at the message, All earlier at the scope', async t => {
  const trip = await startTrip(t)
  const { bot, http } = trip
  assert.equal((await trip.command({ kind: 'collect', scope: { mode: 'from_now' } }, 'c1')).statusCode, 200)
  const before = bot.sayQuietly(alex, 'Dadaocheng walk after lunch?')
  const anchor = bot.sayQuietly(ben, 'Or Fisherman\'s Wharf?')
  const after = bot.sayQuietly(mia, 'Tamsui Old Street first')
  // A message from before collection started is outside the scope and is not read, wherever it is asked from.
  const outside = bot.sayQuietly(ben, 'Old idea', { createdTimestamp: Date.now() - 3_600_000 })
  const here = await trip.command({ kind: 'summarize', range: { mode: 'from_here', messageId: anchor } }, 's1')
  assert.equal(here.statusCode, 202, here.body)
  await bot.settle()
  let view = await http()
  assert.deepEqual(view.memory.sources.map(source => source.id), [anchor, after], 'from the anchor on, nothing before it')
  assert.equal(view.memory.summaries[0].messageCount, 2)

  const all = await trip.command({ kind: 'summarize', range: { mode: 'all_earlier' } }, 's2')
  assert.equal(all.statusCode, 202)
  await bot.settle()
  view = await http()
  assert.deepEqual(view.memory.sources.map(source => source.id).sort(), [before, anchor, after].sort())
  assert.ok(!view.memory.sources.some(source => source.id === outside))
  assert.equal(view.memory.summaries[1].messageCount, 3)
})

test('after a restart the bot catches up on messages posted while it was down, inside the epoch scope and only once', async t => {
  const trip = await startTrip(t)
  const { bot, http } = trip
  assert.equal((await trip.command({ kind: 'collect', scope: { mode: 'from_now' } }, 'c1')).statusCode, 200)
  const live = await bot.say(mia, 'Lunch at Tamsui Old Street?')
  await bot.settle()
  await trip.restart()
  const missed = bot.sayQuietly(ben, 'Riverside café on Day 3')
  const old = bot.sayQuietly(ben, 'Ancient history', { createdTimestamp: Date.now() - 3_600_000 })
  await trip.restart()
  await bot.settle()
  let view = await http()
  assert.deepEqual(view.memory.sources.map(source => source.id), [live, missed])
  assert.ok(!view.memory.sources.some(source => source.id === old), 'a message from before the scope stays unread')
  assert.equal(view.memory.sources[1].importState?.status, 'needs_details')
  const jobs = Number(trip.db.prepare('SELECT count(*) AS n FROM job_queue WHERE kind = ?').get('ingest')!.n)
  await trip.restart()
  await bot.settle()
  assert.equal(Number(trip.db.prepare('SELECT count(*) AS n FROM job_queue WHERE kind = ?').get('ingest')!.n), jobs, 'a second catch-up collects nothing')
  assert.equal((await http()).memory.sources.length, 2)
  assert.deepEqual(log, [])
})

test('edited and deleted messages: edits are imported again, deletions redact the text, and the revision moves only for planning data', async t => {
  const trip = await startTrip(t)
  const { bot, http } = trip
  assert.equal((await trip.command({ kind: 'collect', scope: { mode: 'from_now' } }, 'c1')).statusCode, 200)
  const a = await bot.say(mia, 'Lunch at Tamsui Old Street')
  const b = await bot.say(ben, 'Tamsui Old Street is great')
  await bot.settle()
  let view = await http()
  const tamsui = view.memory.candidates.find(candidate => candidate.label === 'Tamsui Old Street')!
  assert.deepEqual(tamsui.sourceIds, [a, b])
  assert.equal(view.memory.revision, 1)
  const importOf = (id: string) => view.memory.sources.find(source => source.id === id)!

  // The same words again (an embed arriving, an echo) change nothing and import nothing.
  const jobs = () => Number(trip.db.prepare('SELECT count(*) AS n FROM job_queue').get()!.n)
  const jobsBefore = jobs()
  await bot.edit(b, { content: 'Tamsui Old Street is great' })
  assert.equal(jobs(), jobsBefore)

  // A new wording of the same place is read again and attaches again; nothing a plan could use changed.
  const firstJob = (importOf(b).importState as { jobId: string }).jobId
  await bot.edit(b, { content: 'Tamsui Old Street is great, go early' })
  await bot.settle()
  view = await http()
  assert.equal(importOf(b).text, 'Tamsui Old Street is great, go early')
  assert.equal(importOf(b).importState?.status, 'imported')
  assert.notEqual((importOf(b).importState as { jobId: string }).jobId, firstJob)
  assert.deepEqual(view.memory.candidates.find(candidate => candidate.id === tamsui.id)!.sourceIds, [a, b])
  assert.equal(view.memory.revision, 1)
  // The same edit delivered twice is read once.
  await bot.edit(b, { content: 'Tamsui Old Street is great, go early' })
  await bot.settle()
  assert.equal(jobs(), jobsBefore + 1)

  // An edit that names another place moves the message to it, and the new candidate moves the revision.
  await bot.edit(b, { content: 'Actually the Riverside café' })
  await bot.settle()
  view = await http()
  assert.deepEqual(view.memory.candidates.find(candidate => candidate.id === tamsui.id)!.sourceIds, [a])
  assert.deepEqual(view.memory.candidates.find(candidate => candidate.label === 'Riverside café')!.sourceIds, [b])
  assert.equal(view.memory.revision, 2)

  // A preview that only fills in the post's author is a refresh, not a new import.
  const reel = 'https://www.instagram.com/reel/C9x2kQ/'
  const c = await bot.say(alex, 'Saving this ' + reel)
  await bot.settle()
  view = await http()
  const reelJob = (importOf(c).importState as { jobId: string }).jobId
  const revision = view.memory.revision
  await bot.edit(c, { embeds: [{ url: reel, author: { name: 'taipei.eats' }, thumbnail: { url: 'https://img.example.test/t.jpg' } }] })
  await bot.settle()
  view = await http()
  assert.equal(importOf(c).sharedPost?.author, 'taipei.eats')
  assert.equal((importOf(c).importState as { jobId: string }).jobId, reelJob)
  assert.equal(view.memory.revision, revision)

  // A deleted message loses its text, link and media, is left out of summaries and cannot be re-analyzed. What it had already
  // led to stays on the shortlist, and the revision does not move.
  await bot.remove(a)
  view = await http()
  assert.equal(importOf(a).text, '')
  assert.equal(importOf(a).url, null)
  assert.equal(importOf(a).deleted, true)
  assert.equal(trip.db.prepare('SELECT count(*) AS n FROM memory_sources WHERE source_id = ?').get(a)!.n, 0)
  assert.deepEqual(view.memory.candidates.find(candidate => candidate.id === tamsui.id)!.sourceIds, [a])
  assert.equal(view.memory.revision, revision)
  const retry = await trip.command({ kind: 'retry_import', sourceId: a }, 'r1')
  assert.equal(retry.statusCode, 409)
  const summary = await trip.command({ kind: 'summarize', range: { mode: 'all_earlier' } }, 's1')
  await bot.settle()
  assert.equal(summary.statusCode, 202)
  assert.equal((await http()).memory.summaries[0].messageCount, 2, 'the deleted message is not summarized (b and c are)')

  // Several at once (a moderator clearing messages), and a message edited that the bot never saw is read as a new one.
  const d = await bot.say(ben, 'Tamsui Old Street again')
  const e = await bot.say(ben, 'And the Riverside café again')
  await bot.remove(d, e)
  view = await http()
  assert.deepEqual([d, e].map(id => importOf(id).deleted), [true, true])
  assert.equal(view.memory.revision, revision)
  const unseen = bot.sayQuietly(alex, 'Nothing yet')
  await bot.edit(unseen, { content: 'Riverside café again' })
  await bot.settle()
  assert.ok((await http()).memory.sources.some(source => source.id === unseen))
  assert.deepEqual(log, [])
})

test('a collect sent from the app with a wider scope reads the channel back too, but From now on reads nothing earlier', async t => {
  const trip = await startTrip(t)
  const { bot, http } = trip
  const earlier = bot.sayQuietly(ben, 'Tamsui Old Street, definitely')
  assert.equal((await trip.command({ kind: 'collect', scope: { mode: 'from_now' } }, 'c1')).statusCode, 200)
  await bot.settle()
  assert.equal((await http()).memory.sources.length, 0)
  const anchor = bot.sayQuietly(alex, 'Riverside café on Day 2')
  const later = bot.sayQuietly(ben, 'Tamsui Old Street again')
  assert.equal((await trip.command({ kind: 'collect', scope: { mode: 'from_message', messageId: anchor } }, 'c2')).statusCode, 200)
  await bot.settle()
  assert.deepEqual((await http()).memory.sources.map(source => source.id), [anchor, later])
  assert.equal((await trip.command({ kind: 'collect', scope: { mode: 'history' } }, 'c3')).statusCode, 200)
  await bot.settle()
  assert.deepEqual((await http()).memory.sources.map(source => source.id).sort(), [earlier, anchor, later].sort())
})

test('a mention that asks for something is read: a place is saved even before collecting, a question is answered, a place is removed', async t => {
  const trip = await startTrip(t)
  const { bot, http } = trip
  assert.equal((await http()).collection, 'inactive')

  // "永康街牛肉麵" is one shop, not the street and the dish. Of the two shops next to each other, Waymark picks one itself.
  const asked = await bot.say(mia, `<@${botId}> 永康街牛肉麵`)
  await bot.settle()
  let view = await http()
  assert.equal(view.memory.candidates.length, 1)
  const beef = view.memory.candidates[0]
  assert.equal(beef.state, 'resolved')
  assert.equal(beef.place?.id, 'place-yongkang-beef')
  assert.equal(beef.description, '紅燒牛肉麵很有名')
  assert.equal(beef.photoUrl, 'https://lh3.googleusercontent.com/beef-noodles')
  assert.deepEqual(beef.sourceIds, [asked])
  assert.deepEqual(trip.outside.photos, ['places/place-yongkang-beef/photos/photo-0000000001'])
  const card = bot.latest('永康牛肉麵')
  assert.equal(card.body.embeds[0].thumbnail?.url, 'https://lh3.googleusercontent.com/beef-noodles')
  assert.match(card.body.embeds[0].description, /紅燒牛肉麵很有名/)
  // It was a request, not collection: collection stays off and no scope card was posted.
  assert.equal(view.collection, 'inactive')
  assert.ok(!trip.current().fake.posted().some(message => title(message) === 'Which messages should I read?'))

  // Nothing is being read yet, so a question is answered and #18 comes with it (an answer alone would leave the group with no way to start).
  const scopeCards = () => trip.current().fake.posted().filter(message => title(message) === 'Which messages should I read?').length
  await bot.say(alex, `<@${botId}> when is the trip?`)
  assert.match(bot.latest('Waymark').body.embeds[0].description, /2026-11-20/)
  assert.equal(scopeCards(), 1)
  assert.equal(title(trip.current().fake.posted().at(-1)!), 'Which messages should I read?')

  // "The one near 永康公園": the landmark is looked up, the shops around it are sorted by distance, and the saved place moves to the closer one.
  const change = await bot.say(alex, `<@${botId}> change 永康牛肉麵 to the one next to 永康公園`)
  await bot.settle()
  view = await http()
  assert.equal(view.memory.candidates.length, 1, 'the change edits the saved place instead of adding another')
  assert.equal(view.memory.candidates[0].place?.id, 'place-yongkang-beef-2')
  assert.equal(view.memory.candidates[0].label, '永康街牛肉麵館')
  assert.deepEqual(view.memory.candidates[0].sourceIds, [asked, change])
  assert.ok(bot.latest('永康街牛肉麵館'))

  await bot.say(alex, `<@${botId}> remove 永康街牛肉麵館`)
  view = await http()
  assert.equal(view.memory.candidates[0].state, 'excluded')
  assert.match(title(bot.latest(/^Removed/))!, /永康街牛肉麵館/)

  // Words Waymark cannot act on open #18 while no scope was chosen (the scripted model wrote no answer for them).
  const before = trip.current().fake.posted().length
  await bot.say(alex, `<@${botId}> hello`)
  assert.equal(trip.current().fake.posted().length, before + 1)
  assert.equal(scopeCards(), 2)

  // A vague wish ("牛店") is still a request to save a place: nothing matches it, so Waymark asks for details.
  await bot.say(ben, `<@${botId}> 我要吃牛店`)
  await bot.settle()
  view = await http()
  const vague = view.memory.candidates.find(candidate => candidate.label === '牛店')!
  assert.equal(vague.state, 'unresolved')
  assert.ok(bot.latest('Needs details'))

  // Asking to start opens the scope card, as a bare mention does.
  await bot.say(alex, `<@${botId}> start`)
  assert.ok(bot.latest('Which messages should I read?'))
})

// ---------------------------------------------------------------- one place is one candidate, and what a request does to the list

const xiangshan: Place = { id: 'place-xiangshan', name: '象山', coordinates: { lat: 25.027223, lng: 121.576499 }, city: 'Taipei', address: 'Xinyi District, Taipei' }
const xiangshanCafe: Place = { id: 'place-xiangshan-cafe', name: 'Hilltop Cafe', coordinates: { lat: 25.0273, lng: 121.5767 }, city: 'Taipei' }
const landmark101: Place = { id: 'place-101-landmark', name: 'Taipei 101', coordinates: { lat: 25.0339639, lng: 121.5644722 }, city: 'Taipei', address: 'Taipei 101, No. 7, Section 5, Xinyi Rd' }
// The same building under a second place ID, a few steps away.
const entrance101: Place = { id: 'place-101-entrance', name: 'Taipei 101', coordinates: { lat: 25.0336, lng: 121.5646 }, city: 'Taipei', address: '110, Taiwan, Taipei City, Xinyi District, No. 7' }
const junk: Place = { id: 'place-junk', name: 'Taipei City Mall', coordinates: { lat: 25.0478, lng: 121.5170 }, city: 'Taipei' }

// What the scripted model and Places say for one test, on top of the shared world. Anything not scripted falls through to it.
type Script = {
  extract?: (text: string) => { label: string; city?: string | null }[] | undefined
  interpret?: (request: string) => object | undefined
  search?: (query: string) => Place[] | undefined
  searchNear?: (query: string, near: { lat: number; lng: number }, radius?: number) => Place[] | undefined
}
function script(rules: Script) {
  return (outside: ReturnType<typeof world>) => {
    const base = outside.adapters
    const searched: string[] = []
    outside.adapters = {
      ...base,
      model: observe => {
        const model = base.model!(observe)
        return {
          ...model,
          async generate(input) {
            if (input.task === 'extract') {
              const id = /Message ID: (\d+)/.exec(input.text)?.[1] ?? ''
              const found = rules.extract?.(input.text)
              if (found) return { mentions: found.map(item => ({ label: item.label, city: item.city ?? null, near: null, note: null, sourceIds: [id] })) } as never
            }
            if (input.task === 'interpret') {
              const request = /^Request \(from a member\): (.*)$/m.exec(input.text)?.[1] ?? ''
              const found = rules.interpret?.(request)
              if (found) return { places: [], targetId: null, instruction: null, answer: null, ...found } as never
            }
            return model.generate(input)
          },
        }
      },
      places: observe => {
        const places = base.places!(observe)
        return {
          ...places,
          searchPlaces: async (tripId, query) => { searched.push(query); return rules.search?.(query) ?? places.searchPlaces(tripId, query) },
          searchNear: async (tripId, query, near, radius) => {
            searched.push(query)
            return rules.searchNear?.(query, near, radius) ?? rules.search?.(query) ?? places.searchNear!(tripId, query, near, radius)
          },
        }
      },
    }
    ;(outside as { searched?: string[] }).searched = searched
  }
}
const searchedBy = (trip: { outside: unknown }) => (trip.outside as { searched: string[] }).searched

test('a place the chat already has is not stored twice: a second Google ID for it, or the same place picked in Add place, joins the first card', async t => {
  const trip = await startTrip(t, script({
    extract: text => /Taipei 101 maybe/.test(text) ? [{ label: 'Taipei 101' }] : /101 我跳過/.test(text) ? [{ label: '101' }] : undefined,
    search: query => query === 'Taipei 101' ? [landmark101] : query === '101' ? [entrance101] : undefined,
  }))
  const { bot, http } = trip
  assert.equal((await trip.command({ kind: 'collect', scope: { mode: 'from_now' } }, 'c1')).statusCode, 200)

  await bot.say(alex, 'Taipei 101 maybe?')
  await bot.settle()
  let view = await http()
  const first = view.memory.candidates[0]
  assert.equal(first.place?.id, landmark101.id)
  const card = bot.latest('Taipei 101')
  await bot.press(ben, card, /heart/)
  const postedBefore = trip.discord.order.length

  // "101 我跳過欸": Google answers with the same building under another place ID. It is the same candidate, with the vote still on it.
  const comment = await bot.say(mia, '101 我跳過欸 上去又貴又人多 外面看就好')
  await bot.settle()
  view = await http()
  assert.equal(view.memory.candidates.length, 1, 'no second Taipei 101')
  assert.deepEqual(view.memory.candidates[0].sourceIds.length, 2)
  assert.ok(view.memory.candidates[0].sourceIds.includes(comment))
  assert.deepEqual(view.memory.candidates[0].votes, [{ memberId: ben, value: 'heart' }])
  assert.equal(trip.discord.order.length, postedBefore, 'the card is redrawn, not posted again')

  // Add place: a share Waymark could not place (Riverside café, two cafés of that name) is matched to Taipei 101, which already has a card.
  // The two cards become one.
  await bot.say(ben, 'Riverside café on the way?')
  await bot.settle()
  view = await http()
  const riverside = view.memory.candidates.find(candidate => candidate.label === 'Riverside café')!
  assert.equal(riverside.state, 'unresolved')
  const needs = bot.latest('Needs details')
  await bot.press(ben, needs, 'Add place')
  const submit = interaction('modal', `wm:clarify:find:${trip.tripId}:${riverside.id}`, { channelId, messageId: needs.id }, ben, { [venueField]: 'Taipei 101' })
  trip.current().fake.emitter.emit('interactionCreate', submit.raw)
  await trip.current().connection.idle()
  assert.equal(title(needs), '✓ Clarified')
  await bot.press(ben, needs, 'Add to shortlist')
  await bot.settle()
  view = await http()
  assert.equal(view.memory.candidates.length, 1, 'the unresolved share joined the candidate that holds the place')
  const kept = view.memory.candidates[0]
  assert.equal(kept.id, first.id)
  assert.equal(kept.sourceIds.length, 3)
  assert.deepEqual(kept.votes, [{ memberId: ben, value: 'heart' }])
  assert.equal(view.memory.sources.find(source => source.id === kept.sourceIds[2])?.importState?.status, 'imported', 'the share no longer needs details')
  // The card that asked for details is the place card of the surviving candidate now; the old place card shows the same votes.
  assert.equal(title(needs), 'Taipei 101')
  assert.ok(buttonOf(needs, /heart/).custom_id.endsWith(kept.id))
  assert.equal(buttonOf(card, /heart/).label, '1')
})

test('asking for a removed place again puts it back and shows its card, while chat that only mentions it leaves it removed', async t => {
  const trip = await startTrip(t, script({
    interpret: request => /^Tamsui/i.test(request) ? { action: 'save_places', places: [{ label: 'Tamsui Old Street', city: null, near: null, note: null }] }
      : /google\.com\/maps/.test(request) ? { action: 'save_places' } : undefined,
  }))
  const { bot, http } = trip
  assert.equal((await trip.command({ kind: 'collect', scope: { mode: 'from_now' } }, 'c1')).statusCode, 200)
  const shared = await bot.say(ben, 'Tamsui Old Street is a must')
  await bot.settle()
  let view = await http()
  const tamsuiId = view.memory.candidates[0].id
  const exclude = await trip.command({ kind: 'edit_memory', memoryRevision: view.memory.revision, edit: { kind: 'exclude', candidateId: tamsuiId } }, 'x1')
  assert.equal(exclude.statusCode, 200, exclude.body)

  // Chat that mentions the removed place: the message is attached to it, the place stays removed, and no card comes back.
  const posted = trip.discord.order.length
  const chat = await bot.say(alex, 'Tamsui Old Street was fun last time')
  await bot.settle()
  view = await http()
  assert.equal(view.memory.candidates.length, 1)
  assert.equal(view.memory.candidates[0].state, 'excluded')
  assert.deepEqual(view.memory.candidates[0].sourceIds, [shared, chat])
  assert.equal(trip.discord.order.length, posted, 'nothing is posted for a removed place')

  // Asking for it in so many words restores it, and Waymark answers with its card even though the place had one before.
  const asked = await bot.say(mia, `<@${botId}> Tamsui please, add it back`)
  await bot.settle()
  view = await http()
  assert.equal(view.memory.candidates.length, 1)
  assert.equal(view.memory.candidates[0].state, 'resolved')
  assert.deepEqual(view.memory.candidates[0].sourceIds, [shared, chat, asked])
  assert.equal(view.memory.candidates[0].place?.id, 'ChIJkf3MYFilQjQRxSE-z1AbDKQ')
  assert.equal(trip.discord.order.length, posted + 1, 'a card for the restored place is posted')
  assert.equal(title(trip.current().fake.posted().at(-1)!), 'Tamsui Old Street')
  assert.ok(view.memory.revision > 0)

  // Sharing a Google Maps link to a removed place directly to the bot restores it too.
  await trip.command({ kind: 'edit_memory', memoryRevision: view.memory.revision, edit: { kind: 'exclude', candidateId: tamsuiId } }, 'x2')
  await bot.say(alex, `<@${botId}> https://www.google.com/maps/place/Tamsui+Old+Street/@25.1689,121.4441,17z/data=!4m5!3m4!1s0x0:0x0!8m2!3d25.1689!4d121.4441`)
  await bot.settle()
  assert.equal((await http()).memory.candidates[0].state, 'resolved')
})

test('an Instagram link with a few words next to the mention gets the placeholder, not a search for a label the model made up', async t => {
  const trip = await startTrip(t, script({
    interpret: request => /instagram/.test(request) && !/牛肉麵/.test(request) ? { action: 'save_places', places: [{ label: 'Instagram 連結地點', city: null, near: null, note: null }] } : undefined,
    search: query => /instagram/i.test(query) ? [junk] : undefined,
  }))
  const { bot, http } = trip
  const asked = await bot.say(mia, `<@${botId}> https://www.instagram.com/p/Cabc123/ 這間看起來不錯`)
  await bot.settle()
  assert.deepEqual(searchedBy(trip).filter(query => /instagram|連結/i.test(query)), [], 'no search for the invented label')
  const view = await http()
  assert.equal(view.memory.candidates.length, 1)
  assert.equal(view.memory.candidates[0].state, 'unresolved')
  assert.equal(view.memory.candidates[0].label, 'Place from Instagram')
  assert.deepEqual(view.memory.candidates[0].choices, [])
  assert.deepEqual(view.memory.candidates[0].sourceIds, [asked])
  assert.match(bot.latest('Needs details').body.embeds[0].description, /No clear place name found/)

  // A name the member typed next to the link is still searched.
  await bot.say(ben, `<@${botId}> 永康街牛肉麵 https://www.instagram.com/p/Cxyz987/`)
  await bot.settle()
  assert.ok((await http()).memory.candidates.some(candidate => candidate.place?.id === 'place-yongkang-beef'))
})

test('the original post on a card shows no mention markup: the bot is dropped and a member becomes @name', async t => {
  const trip = await startTrip(t)
  const { bot, http } = trip
  const asked = await bot.say(mia, `<@${botId}> 永康街牛肉麵 <@${ben}> 你說的這間？`)
  await bot.settle()
  const view = await http()
  const stored = view.memory.sources.find(source => source.id === asked)!
  const name = view.members.find(member => member.id === ben)!.name
  assert.equal(stored.text, `永康街牛肉麵 @${name} 你說的這間？`)
  const quote = bot.latest('永康牛肉麵').body.embeds[0].fields.find((field: { name: string }) => field.name === 'Original post').value as string
  assert.ok(!quote.includes('<@') && !quote.includes(botId), quote)
  assert.match(quote, new RegExp(`^永康街牛肉麵 @${name}`))
})

test('a Maps link that names the place in English is matched to the one Google result next to it, but two close results are left to the group', async t => {
  const trip = await startTrip(t, script({
    searchNear: query => /Elephant Mountain/.test(query) ? [xiangshan] : /Busy Hill/.test(query) ? [xiangshan, xiangshanCafe] : undefined,
  }))
  const { bot, http } = trip
  assert.equal((await trip.command({ kind: 'collect', scope: { mode: 'from_now' } }, 'c1')).statusCode, 200)
  await bot.say(alex, 'https://www.google.com/maps/place/Elephant+Mountain/@25.0272,121.5765,17z/data=!3m1!4b1')
  await bot.settle()
  let view = await http()
  assert.equal(view.memory.candidates.length, 1)
  assert.equal(view.memory.candidates[0].state, 'resolved')
  assert.equal(view.memory.candidates[0].place?.id, xiangshan.id)
  assert.ok(bot.latest('象山'))

  await bot.say(alex, 'https://www.google.com/maps/place/Busy+Hill/@25.0272,121.5765,17z/data=!3m1!4b1')
  await bot.settle()
  view = await http()
  const busy = view.memory.candidates.find(candidate => candidate.label === 'Busy Hill')!
  assert.equal(busy.state, 'unresolved')
  assert.deepEqual(busy.choices.map(place => place.id).sort(), [xiangshan.id, xiangshanCafe.id].sort())
})

test('Include earlier messages counts only what would be read: not the bot, other bots, system notices, empty messages, mentions or outsiders', async t => {
  const trip = await startTrip(t)
  const { bot } = trip
  bot.sayQuietly(alex, 'Tamsui Old Street looks great')
  bot.sayQuietly(ben, 'Riverside café maybe?')
  bot.sayQuietly(alex, '', {})
  bot.sayQuietly(botId, 'Needs details', { author: { id: botId, bot: true } })
  bot.sayQuietly('555', 'Another bot says hi', { author: { id: '555', bot: true } })
  bot.sayQuietly('666', 'Pinned a message', { system: true })
  bot.sayQuietly('777', 'Somebody outside the trip')
  bot.sayQuietly(mia, `<@${botId}> catch up`)
  await bot.say(mia, `<@${botId}>`)
  const chooser = bot.latest('Which messages should I read?')
  assert.equal(buttonOf(chooser, /^Include earlier messages/).label, 'Include earlier messages · 2 messages')
})

test('All earlier still reads what was collected before a pause and a fresh From now on', async t => {
  const trip = await startTrip(t)
  const { bot, http, command } = trip
  assert.equal((await command({ kind: 'collect', scope: { mode: 'from_now' } }, 'c1')).statusCode, 200)
  const first = await bot.say(mia, 'Lunch at Tamsui Old Street?')
  await bot.settle()
  assert.equal((await command({ kind: 'pause' }, 'p1')).statusCode, 200)
  await bot.say(ben, 'Riverside café while paused')
  await bot.settle()
  assert.equal((await command({ kind: 'collect', scope: { mode: 'from_now' } }, 'c2')).statusCode, 200)
  assert.equal((await command({ kind: 'summarize', range: { mode: 'all_earlier' } }, 's1')).statusCode, 202)
  await bot.settle()
  const view = await http()
  assert.equal(view.memory.summaries.length, 1, 'the summary found the message collected before the pause')
  assert.equal(view.memory.summaries[0].messageCount, 1)
  assert.deepEqual(view.memory.summaries[0].notes[0].sourceIds, [first])
})

test('a summary asked by mention is posted once, with a poll in Chinese, and the chooser ends in a done state', async t => {
  summaryPoll = 'cjk'
  t.after(() => { summaryPoll = true })
  // A short poll interval brings the chooser's own redraws into the same moment as the finished-job announcement.
  const trip = await startTrip(t, undefined, 5)
  const { bot, command, http } = trip
  assert.equal((await command({ kind: 'collect', scope: { mode: 'from_now' } }, 'c1')).statusCode, 200)
  await bot.say(mia, 'Lunch at Tamsui Old Street?')
  await bot.settle()
  await bot.press(alex, bot.latest('Tamsui Old Street'), /heart/)
  await bot.say(alex, `<@${botId}> summarize`)
  await bot.settle()
  await wait(60)
  await bot.settle()
  const posted = trip.current().fake.posted()
  assert.equal(posted.filter(message => title(message) === 'Discussion summary').length, 1, posted.map(title).join(' | '))
  const poll = bot.latest('晚上要做什麼？')
  assert.deepEqual(rows(poll).map(item => item.label.slice(0, 2)), ['A ', 'B '])
  const done = bot.latest(/Summarized/)
  assert.equal(title(done), '✓ Summarized · All earlier')
  assert.ok(buttonOf(done, 'Jump to summary').url.endsWith(`/${bot.latest('Discussion summary').id}`))
  // The poll takes votes although the option IDs are Chinese.
  await bot.press(mia, poll, /^A /)
  assert.deepEqual((await http()).memory.summaries[0].poll!.options.map(option => option.voterIds), [[mia], []])
  assert.deepEqual(log, [])
})

test('a mention with words before any scope was chosen opens #18, with the answer first when there is one, but a place is still saved', async t => {
  const trip = await startTrip(t)
  const { bot, http } = trip
  const scopeCards = () => trip.current().fake.posted().filter(message => title(message) === 'Which messages should I read?').length
  // A plan request has nothing to plan from yet: #18, not a plan job.
  await bot.say(mia, `大家～我先開個 <@${botId}> plan Taipei three days`)
  await bot.settle()
  assert.equal(scopeCards(), 1)
  assert.ok(!trip.current().fake.posted().some(message => title(message) === 'Working'))
  assert.equal(trip.db.prepare("SELECT COUNT(*) AS n FROM job_queue WHERE kind LIKE 'plan%'").get()!.n, 0)
  // A question is answered and #18 follows it.
  await bot.say(alex, `<@${botId}> when is the trip?`)
  assert.match(bot.latest('Waymark').body.embeds[0].description, /2026-11-20/)
  assert.equal(title(trip.current().fake.posted().at(-1)!), 'Which messages should I read?')
  assert.equal(scopeCards(), 2)
  // A concrete place is saved as before, without #18.
  await bot.say(ben, `<@${botId}> 永康街牛肉麵`)
  await bot.settle()
  assert.equal(scopeCards(), 2)
  assert.equal((await http()).memory.candidates.length, 1)
  assert.equal((await http()).collection, 'inactive')
  // Once a scope is chosen the same words reach the planner.
  const chosen = await bot.press(mia, bot.latest('Which messages should I read?'), /^From now on/)
  assert.deepEqual(chosen.replies, [])
  await bot.say(mia, `<@${botId}> plan Taipei three days`)
  await bot.settle()
  assert.equal(scopeCards(), 1, 'the chosen card was edited; the other one is still open')
  assert.ok(bot.latest(/^Draft itinerary|^Working|^Couldn/))
})

test('a change asked by mention while a draft is pending revises that draft, so one proposal is live and the old cards close', async t => {
  const trip = await startTrip(t)
  const { bot, command, http } = trip
  assert.equal((await command({ kind: 'collect', scope: { mode: 'from_now' } }, 'c1')).statusCode, 200)
  await bot.say(mia, 'Lunch at Tamsui Old Street?')
  await bot.settle()
  await bot.say(alex, `<@${botId}> plan day 2 lunch in Tamsui`)
  await bot.settle()
  const first = bot.latest(/^Change proposal/)
  const firstDraft = bot.latest('Draft itinerary')
  let pending = (await http()).pending.filter(proposal => proposal.status === 'pending')
  assert.equal(pending.length, 1)
  const firstId = pending[0].id

  await bot.say(ben, `<@${botId}> plan move lunch to 1pm`)
  await bot.settle()
  pending = (await http()).pending.filter(proposal => proposal.status === 'pending')
  assert.equal(pending.length, 1, 'only one proposal is live')
  assert.notEqual(pending[0].id, firstId)
  const plans = trip.db.prepare("SELECT kind FROM job_queue WHERE kind LIKE 'plan%' ORDER BY created_at").all().map(row => row.kind)
  assert.deepEqual(plans, ['plan.draft', 'plan.revise'])
  // The first proposal card says it was replaced and has no live buttons; so does the first #19.
  assert.match(first.body.embeds[0].description, /Out of date/)
  assert.deepEqual(rows(first).map(item => item.label), ['Open in app'])
  assert.equal(title(firstDraft), 'Draft replaced')
  assert.ok(!rows(firstDraft).some(item => item.label === 'Edit'))
  const live = trip.current().fake.posted().filter(message => /^Change proposal/.test(title(message) ?? '') && rows(message).some(item => item.label === 'Apply'))
  assert.equal(live.length, 1)

  // Applying the live proposal closes its #19 card as well.
  const secondDraft = trip.current().fake.posted().filter(message => title(message) === 'Draft itinerary').at(-1)!
  assert.ok(rows(secondDraft).some(item => item.label === 'Edit'))
  await bot.press(alex, live[0], 'Apply')
  assert.equal(title(secondDraft), '✓ Draft applied · Itinerary v1')
  assert.deepEqual(rows(secondDraft).map(item => item.label), ['View proposal', 'Open in app'])
})
