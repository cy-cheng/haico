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
import { ProviderError } from '../model/provider.js'
import { createMemoryService, type MemoryAdapters } from '../memory/index.js'
import { registerPlanner } from '../planner/index.js'
import { venueField } from './cards.js'
import { snowflakeAt } from './server-ports.js'
import { createDiscordStore } from './store.js'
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
// The warnings the scripted planner attaches to a draft.
let planWarnings: { code: string; message: string; stopId: null }[] = []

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
          if (/上一版|previous version|go back/i.test(request)) return { ...none, action: 'restore', answer: '好的，這些是之前的版本，請選一個。' }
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
        kind: 'drafted', changes: [], question: null, options: [], reason: null, warnings: planWarnings, sourceIds: [place.sourceIds[0]],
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
type Channel = { messages: Map<string, Posted>; order: string[]; history: any[]; sendFails?: boolean }
const newChannel = (): Channel => ({ messages: new Map(), order: [], history: [] })

function fakeClient(shared: Channel) {
  const { messages, order, history } = shared
  const channel = {
    id: channelId, guildId, isTextBased: () => true, isSendable: () => true,
    async send(body: any) {
      if (shared.sendFails) throw new Error('Missing Access')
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

const welcomesIn = (channel: Channel) => channel.order.map(id => channel.messages.get(id)!).filter(message => message.body.embeds?.[0]?.title === 'Hi, I\u2019m Waymark')
const welcomeText = (tripName: string) => `I\u2019m the trip planner for **${tripName}**. I don\u2019t read this channel until someone mentions <@${botId}> and chooses which messages I may read.\n\n`
  + 'Mention me with a place, a question, \u201csummarize\u201d, or a change to the plan.'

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

test('Discord end to end: collect, import, vote, resolve, summarize, plan, review, apply, save, download, restart', async (t: TestContext) => {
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
  // Linking the trip made the bot say hello, once, in the channel.
  await current.connection.idle()
  assert.deepEqual(welcomesIn(discord).map(item => item.body.embeds[0].description), [welcomeText('Taipei Fall Trip')])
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
  assert.equal(buttonOf(placeCard, heart).label, 'Must go 1')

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
  assert.equal(title(working), 'Plan ready')
  const proposalCard = bot.latest(/^Change proposal/)
  assert.ok(buttonOf(proposalCard, 'Apply'))
  assert.equal((await http()).pending.length, 1)

  // Any member applies it: #20 becomes the applied card, which carries Save & finish itself. Nothing is posted below it, and there is no Confirm.
  const beforeApply = discord.order.length
  await bot.press(alex, proposalCard, 'Apply')
  assert.equal((await http()).accepted?.version, 1)
  const versionCard = bot.latest(/^✓ Applied/)
  assert.equal(discord.order.length, beforeApply, 'no #21 is posted')
  assert.deepEqual(rows(versionCard).map(item => item.label), ['Save & finish', 'Open in app'])
  assert.deepEqual((await http()).accepted?.confirmedBy, [])

  // Save & finish opens a private dialog. The bot restarts before anyone answers it.
  const dialog = (await bot.press(alex, versionCard, 'Save & finish')).replies[0]
  assert.equal(title(dialog), 'Save & finish?')

  // ---- Restart: a new server, queue and bot on the same database and the same channel. Every card must keep working.
  const messagesBefore = discord.order.length
  await stop(current)
  current = await boot(db, readable, outside, discord)
  await bot.settle()
  assert.equal(discord.order.length, messagesBefore, 'finished jobs are not announced a second time')
  assert.equal(welcomesIn(discord).length, 1, 'the welcome is not posted again after a restart')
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
  // What the web search answers for a suggest job. It gets the JSON the job sent; throwing is the model failing.
  suggest?: (text: string) => object | undefined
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
            if (input.task === 'suggest') {
              const found = rules.suggest?.(input.text)
              if (found) return found as never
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
  assert.equal(buttonOf(card, /heart/).label, 'Must go 1')
})

test('a vote cast in the app redraws the place card in the channel', async t => {
  const trip = await startTrip(t, script({
    interpret: request => /^Tamsui/i.test(request) ? { action: 'save_places', places: [{ label: 'Tamsui Old Street', city: null, near: null, note: null }] } : undefined,
  }))
  const { bot, http, tripId } = trip
  assert.equal((await trip.command({ kind: 'collect', scope: { mode: 'from_now' } }, 'c1')).statusCode, 200)
  await bot.say(ben, 'Tamsui Old Street is a must')
  await bot.settle()
  const view = await http()
  const tamsui = view.memory.candidates[0]
  const heart = `wm:place:heart:${tripId}:${tamsui.id}`
  assert.equal(buttonOf(bot.latest('Tamsui Old Street'), heart).label, 'Must go 0')
  const voted = await trip.command({ kind: 'edit_memory', memoryRevision: view.memory.revision, edit: { kind: 'vote', candidateId: tamsui.id, value: 'heart' } }, 'v1', alex)
  assert.equal(voted.statusCode, 200, voted.body)
  await bot.settle()
  assert.equal(buttonOf(bot.latest('Tamsui Old Street'), heart).label, 'Must go 1')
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
  assert.ok(bot.latest(/^Plan ready|^Working|^Couldn/))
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
  const firstDraft = bot.latest('Plan ready')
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
  // The replaced card shrinks to one line with a link to the live one: no embed, no buttons.
  assert.deepEqual(first.body.embeds, [])
  assert.deepEqual(rows(first), [])
  assert.equal(title(firstDraft), 'Draft replaced by a newer proposal')
  assert.deepEqual(rows(firstDraft), [])
  const live = trip.current().fake.posted().filter(message => /^Change proposal/.test(title(message) ?? '') && rows(message).some(item => item.label === 'Apply'))
  assert.equal(live.length, 1)
  assert.equal(first.body.content, `**Replaced by a newer proposal.** Newest: <https://discord.com/channels/${guildId}/${channelId}/${live[0].id}>`)

  // Applying the live proposal closes its #19 card as well.
  const secondDraft = trip.current().fake.posted().filter(message => title(message) === 'Plan ready').at(-1)!
  // The live #19 has one link, to the live proposal card; the replaced one has none. No two cards lead to different proposals.
  assert.deepEqual(rows(secondDraft).map(item => item.label), ['Go to proposal'])
  assert.equal(rows(secondDraft)[0].url, `https://discord.com/channels/${guildId}/${channelId}/${live[0].id}`)
  await bot.press(alex, live[0], 'Apply')
  assert.equal(title(secondDraft), '✓ Draft applied · Itinerary v1')
  assert.deepEqual(rows(secondDraft), [])
})

test('a plan asked by mention keeps the member\'s own words as the request source and sends them to the planner next to the restatement', async t => {
  const words = 'Day 3 可以晚一點出發嗎？10:30 再走，然後故宮不要去了'
  const restated = 'Start the day with the National Palace Museum (2026-11-21) at 10:30 and skip the museum'
  const trip = await startTrip(t, script({ interpret: request => request.includes('Day 3') ? { action: 'plan', instruction: restated } : undefined }))
  const { bot, http } = trip
  assert.equal((await trip.command({ kind: 'collect', scope: { mode: 'from_now' } }, 'c1')).statusCode, 200)
  const said = await bot.say(alex, `<@${botId}> ${words}`)
  await bot.settle()
  const view = await http()
  assert.equal(view.memory.sources.find(source => source.id === said)?.text, words, 'the source is what the member wrote')
  assert.ok(!view.memory.sources.some(source => source.text === restated), 'the restatement alone is not stored as a source')
  const request = JSON.parse(String(trip.db.prepare("SELECT payload FROM job_queue WHERE kind LIKE 'plan%' ORDER BY created_at").all()[0].payload)).request
  assert.equal(request.instruction, `${restated}\nMember's words: "${words}"`)
})

test('removing a place that is in the plan asks the planner to take it out, instead of only dropping it from the shortlist', async t => {
  let target = ''
  const trip = await startTrip(t, script({ interpret: request => request.includes('不要去') ? { action: 'remove_place', targetId: target } : undefined }))
  const { bot, http } = trip
  assert.equal((await trip.command({ kind: 'collect', scope: { mode: 'from_now' } }, 'c1')).statusCode, 200)
  await bot.say(mia, 'Lunch at Tamsui Old Street?')
  await bot.settle()
  await bot.say(alex, `<@${botId}> plan day 2 lunch in Tamsui`)
  await bot.settle()
  await bot.press(alex, bot.latest(/^Change proposal/), 'Apply')
  const before = await http()
  const stop = before.accepted!.itinerary.days.flatMap(day => day.stops)[0]
  target = stop.candidateId
  await bot.say(alex, `<@${botId}> 這個不要去了`)
  await bot.settle()
  const view = await http()
  assert.notEqual(view.memory.candidates.find(candidate => candidate.id === target)?.state, 'excluded', 'still on the shortlist until the change is applied')
  const plans = trip.db.prepare("SELECT payload FROM job_queue WHERE kind LIKE 'plan%' ORDER BY created_at").all()
  assert.equal(plans.length, 2)
  assert.match(JSON.parse(String(plans[1].payload)).request.instruction, /^Remove .+ from the itinerary\./)
})

// ---------------------------------------------------------------- suggested places

const suggestRules = (extra: Partial<Script> = {}) => script({
  interpret: request => /推薦|有什麼好去/.test(request) ? { action: 'suggest', instruction: request } : undefined,
  suggest: () => ({ places: [{ name: 'Tamsui Old Street', city: 'New Taipei', reason: 'Fills the open afternoon of Day 2.' }], note: 'Looked for a river walk.' }),
  ...extra,
})

test('a mention that asks for places starts a suggest job for the day it names, and the places come back as cards members can vote on', async t => {
  const trip = await startTrip(t, suggestRules())
  const { bot, http } = trip
  // Nothing is being collected yet: suggesting works without a scope, and nothing is read.
  await bot.say(alex, `<@${botId}> Day 2 下午空著有什麼好去的`)
  assert.equal(title(bot.latest('Looking for places')), 'Looking for places')
  const job = trip.db.prepare("SELECT payload FROM job_queue WHERE kind = 'suggest'").all()
  assert.equal(job.length, 1)
  assert.deepEqual(JSON.parse(String(job[0].payload)), { kind: 'suggest', text: 'Day 2 下午空著有什麼好去的', date: '2026-11-21', fromDiscord: true })
  await bot.settle()
  const list = bot.latest('Waymark suggests 1 place')
  assert.match(list.body.embeds[0].description, /Looked for a river walk\.[\s\S]*Tamsui Old Street[\s\S]*Fills the open afternoon/)
  const card = bot.latest('Tamsui Old Street')
  const description = card.body.embeds[0].description as string
  assert.match(description, /✨ \*\*Suggested by Waymark\*\* — Fills the open afternoon of Day 2\./)
  assert.ok(!card.body.embeds[0].fields.some((field: { name: string }) => field.name === 'Original post'), 'no original post line')
  assert.ok(!rows(card).some(item => item.label === 'Original post'))
  const view = await http()
  const added = view.memory.candidates.find(candidate => candidate.suggested)!
  assert.equal(added.place?.name, 'Tamsui Old Street')
  // One reply, one list and one card: nothing else was posted.
  assert.equal(trip.discord.order.map(id => trip.discord.messages.get(id)!).filter(message => message.body.embeds?.[0]?.title !== 'Hi, I\u2019m Waymark').length, 3, 'welcome aside: the reply, the list, the card')
  // Members vote on it like on a shared place.
  await bot.press(ben, card, `wm:place:heart:${trip.tripId}:${added.id}`)
  assert.deepEqual((await http()).memory.candidates.find(candidate => candidate.id === added.id)!.votes, [{ memberId: ben, value: 'heart' }])
})

test('a request for places that finds nothing new posts only the note, and a failed search posts a short failure', async t => {
  let fail = false
  const trip = await startTrip(t, suggestRules({
    suggest: () => { if (fail) throw new ProviderError('openrouter', 'transport'); return { places: [], note: 'Nothing new fits that.' } },
  }))
  const { bot } = trip
  await bot.say(alex, `<@${botId}> 推薦宜蘭景點`)
  const before = trip.discord.order.length
  await bot.settle()
  assert.equal(trip.discord.order.length, before + 1, 'only the note')
  assert.equal(bot.latest('Waymark').body.embeds[0].description, 'Nothing new fits that.')
  fail = true
  await bot.say(ben, `<@${botId}> 推薦台北景點`)
  await bot.settle()
  assert.match(bot.latest('Could not find places').body.embeds[0].description, /Waymark could not search for places right now/)
  assert.ok(!(await trip.http()).memory.candidates.length)
})

// ---------------------------------------------------------------- the one-time welcome

test('the welcome is posted once when the trip is linked, not on restarts, reconnects or a retried creation, and says what the bot does not read', async t => {
  const trip = await startTrip(t)
  const { discord } = trip
  await trip.current().connection.idle()
  const welcome = welcomesIn(discord)
  assert.equal(welcome.length, 1)
  assert.equal(welcome[0].body.embeds[0].description, welcomeText('Taipei Fall Trip'))
  assert.match(welcome[0].body.embeds[0].description, /don.t read this channel until someone mentions/)
  assert.deepEqual(welcome[0].body.components, [])
  // Nothing about the trip was read: the welcome is the only message.
  assert.equal(discord.order.length, 1)
  assert.equal(Number(trip.db.prepare('SELECT count(*) AS n FROM discord_welcomes WHERE posted = 1').get()!.n), 1)

  // The same creation sent again (a retry) answers with the same trip and posts nothing.
  const sessions = await signIn(trip.current().server, 'code-111')
  const again = await trip.current().server.app.inject({
    method: 'POST', url: '/api/v1/trips', headers: { ...bearer(sessions), 'idempotency-key': 'create' },
    payload: { name: 'Taipei Fall Trip', channelId, timezone: 'Asia/Taipei', firstDate: '2026-11-20', lastDate: '2026-11-22' },
  })
  assert.equal(again.statusCode, 201, again.body)
  await trip.current().connection.idle()
  assert.equal(welcomesIn(discord).length, 1)

  // A gateway reconnect (ready, resume) and two restarts do not repeat it.
  trip.current().fake.emitter.emit('shardReady')
  trip.current().fake.emitter.emit('shardResume')
  await trip.current().connection.idle()
  await trip.restart()
  await trip.restart()
  await trip.current().connection.idle()
  assert.equal(welcomesIn(discord).length, 1)
  assert.deepEqual(log, [])
})

test('a welcome that cannot be posted does not break the trip creation, and is posted once at the next start', async t => {
  log.length = 0
  const db = testDatabase()
  const readable: Readable = { [channelId]: [mia] }
  const outside = world()
  const discord = newChannel()
  discord.sendFails = true
  let current = await boot(db, readable, outside, discord)
  t.after(async () => { await stop(current).catch(() => undefined); db.close() })
  const session = await signIn(current.server, 'code-111')
  const made = await current.server.app.inject({
    method: 'POST', url: '/api/v1/trips', headers: { ...bearer(session), 'idempotency-key': 'create' },
    payload: { name: 'Taipei Fall Trip', channelId, timezone: 'Asia/Taipei', firstDate: '2026-11-20', lastDate: '2026-11-22' },
  })
  assert.equal(made.statusCode, 201, made.body)
  await current.connection.idle()
  assert.equal(welcomesIn(discord).length, 0)
  assert.ok(log.some(entry => /could not post its welcome/.test(String((entry as unknown[])[0]))), 'the failure is logged')
  assert.equal(Number(db.prepare('SELECT count(*) AS n FROM discord_welcomes').get()!.n), 0, 'the claim was given back')
  assert.equal(made.json<{ name: string }>().name, 'Taipei Fall Trip')

  // Discord works again: the next start posts it, and the one after that does not.
  discord.sendFails = false
  await stop(current)
  current = await boot(db, readable, outside, discord)
  assert.equal(welcomesIn(discord).length, 1)
  await stop(current)
  current = await boot(db, readable, outside, discord)
  assert.equal(welcomesIn(discord).length, 1)
  log.length = 0
})

test('a trip created while the bot was away is welcomed when it connects', async t => {
  log.length = 0
  const db = testDatabase()
  const readable: Readable = { [channelId]: [mia] }
  const outside = world()
  const discord = newChannel()
  let current: Boot | undefined
  t.after(async () => { await stop(current!).catch(() => undefined); db.close() })
  // The bot ran on this database before (its tables exist), so the trip below is new to it, not one from before the welcome existed.
  createDiscordStore(db)
  // The trip is linked in the database while no bot is connected (here, straight through the lifecycle, as a server without the bot does).
  const server = buildServer(db, { config: testConfig(), fetch: fakeDiscord(), channelAccess: fakeChannels(readable) })
  const session = await signIn(server, 'code-111')
  const made = await server.app.inject({
    method: 'POST', url: '/api/v1/trips', headers: { ...bearer(session), 'idempotency-key': 'create' },
    payload: { name: 'Offline Trip', channelId, timezone: 'Asia/Taipei', firstDate: '2026-11-20', lastDate: '2026-11-22' },
  })
  assert.equal(made.statusCode, 201, made.body)
  await server.app.close()
  assert.equal(welcomesIn(discord).length, 0)
  current = await boot(db, readable, outside, discord)
  assert.deepEqual(welcomesIn(discord).map(item => item.body.embeds[0].description), [welcomeText('Offline Trip')])
})

// ---------------------------------------------------------------- versions applied and changed in the app

// A draft made from the app. The bot posts its #20 when the job ends, as it does for a draft asked for in Discord. With `card: false` the post
// fails and the job is marked announced, so the proposal stays without a #20 (the case of an app-applied version that gets a #21 card).
// Tamsui is collected, then a plan job runs. Returns the pending proposal's ID.
async function appDraft(trip: Awaited<ReturnType<typeof startTrip>>, { card = true }: { card?: boolean } = {}): Promise<string> {
  const { bot, command, http } = trip
  assert.equal((await command({ kind: 'collect', scope: { mode: 'from_now' } }, 'collect')).statusCode, 200)
  await bot.say(mia, 'Lunch at Tamsui Old Street?')
  await bot.settle()
  if (!card) trip.discord.sendFails = true
  const planned = await command({ kind: 'plan', base: { planVersion: 0, memoryRevision: (await http()).memory.revision }, request: { kind: 'draft' } }, 'draft')
  assert.equal(planned.statusCode, 202, planned.body)
  await bot.settle()
  if (!card) {
    trip.discord.sendFails = false
    const store = createDiscordStore(trip.db)
    for (const row of trip.db.prepare("SELECT id FROM job_queue WHERE kind = 'plan.draft'").all()) {
      store.claimJob(String(row.id))
      store.markPosted(String(row.id))
    }
    for (let at = log.length - 1; at >= 0; at--) if (/could not announce job/.test(String((log[at] as unknown[])[0]))) log.splice(at, 1)
  }
  const pending = (await http()).pending.filter(proposal => proposal.status === 'pending')
  assert.equal(pending.length, 1)
  return pending[0].id
}

// Every version card, in the order posted: a live one has the "Itinerary vN" embed, a replaced one is the one-line text.
const versionCardsIn = (run: Boot) => run.fake.posted().filter(message => /^Itinerary v\d+$/.test(title(message) ?? '')
  || /^Itinerary v\d+ was replaced by version \d+\./.test(message.body.content ?? ''))
const nameOf = (view: TripView, id: string) => view.members.find(member => member.id === id)!.name

test('a proposal applied in the app posts one version card with nothing to confirm; a retry, a restart and the old confirm command change nothing', async t => {
  const trip = await startTrip(t)
  const { command, http, discord } = trip
  const proposalId = await appDraft(trip, { card: false })
  assert.deepEqual(trip.current().fake.posted().filter(message => /^Change proposal/.test(title(message) ?? '')), [], 'the app draft has no Discord card')
  const before = discord.order.length

  const applied = await command({ kind: 'decide', proposalId, action: 'apply' }, 'apply', mia)
  assert.equal(applied.statusCode, 200, applied.body)
  await trip.current().connection.idle()
  assert.equal(discord.order.length, before + 1, 'exactly one message')
  const view = await http()
  const card = versionCardsIn(trip.current())[0]
  assert.equal(title(card), 'Itinerary v1')
  const description = () => card.body.embeds[0].description as string
  assert.equal(description().split('\n')[0], `**${nameOf(view, mia)} applied version 1**`)
  assert.match(description(), /Tamsui Old Street/)
  assert.doesNotMatch(JSON.stringify(card.body), /onfirm|waiting for/)
  assert.deepEqual(rows(card).map(item => item.label), ['Save & finish', 'Open in app'])
  assert.equal(buttonOf(card, 'Open in app').url, `https://waymark.example.test/trips/${trip.tripId}`)
  assert.equal(buttonOf(card, 'Open in app').style, 5)

  // The app's confirm command stays in the API for compatibility, but the channel hears nothing about it.
  const shown = JSON.stringify(card.body)
  await command({ kind: 'confirm', planVersion: 1 }, 'c-mia', mia)
  await command({ kind: 'unconfirm', planVersion: 1 }, 'u-mia', mia)
  await trip.current().connection.idle()
  assert.equal(discord.order.length, before + 1)
  assert.equal(JSON.stringify(card.body), shown)

  // Restarts and reconnects do not post it again, and a retried apply (same key) posts nothing either.
  await trip.restart()
  trip.current().fake.emitter.emit('shardReady')
  await trip.current().connection.idle()
  await command({ kind: 'decide', proposalId, action: 'apply' }, 'apply', mia)
  await trip.current().connection.idle()
  assert.equal(discord.order.length, before + 1)
  assert.deepEqual(log, [])
})

test('a version applied in the app after the draft was posted in Discord redraws that #20 instead of posting a card, and no #21 ever follows', async t => {
  const trip = await startTrip(t)
  const { bot, command, discord } = trip
  assert.equal((await command({ kind: 'collect', scope: { mode: 'from_now' } }, 'c1')).statusCode, 200)
  await bot.say(mia, 'Lunch at Tamsui Old Street?')
  await bot.settle()
  await bot.say(alex, `<@${botId}> plan day 2 lunch in Tamsui`)
  await bot.settle()
  const proposalCard = bot.latest(/^Change proposal/)
  const draft = bot.latest('Plan ready')
  const proposalId = (await trip.http()).pending[0].id
  const before = discord.order.length

  assert.equal((await command({ kind: 'decide', proposalId, action: 'apply' }, 'apply', alex)).statusCode, 200)
  await trip.current().connection.idle()
  assert.equal(discord.order.length, before, 'nothing is posted twice')
  assert.match(title(proposalCard)!, /^✓ Applied · Itinerary v1/)
  assert.deepEqual(rows(proposalCard).map(item => item.label), ['Save & finish', 'Open in app'])
  assert.equal(title(draft), '✓ Draft applied · Itinerary v1', 'the #19 closes as it does for a button')
  assert.deepEqual(versionCardsIn(trip.current()), [])

  // Confirming in the app (still in the API) posts nothing: there is no count to show.
  await command({ kind: 'confirm', planVersion: 1 }, 'c-mia', mia)
  await trip.current().connection.idle()
  assert.equal(discord.order.length, before)
  assert.deepEqual(versionCardsIn(trip.current()), [])
  assert.deepEqual(log, [])
})

test('a proposal applied with the Discord button posts nothing extra; Save & finish is on the #20, and an old Confirm version button only gets a private note', async t => {
  const trip = await startTrip(t)
  const { bot, command, http, discord } = trip
  assert.equal((await command({ kind: 'collect', scope: { mode: 'from_now' } }, 'c1')).statusCode, 200)
  await bot.say(mia, 'Lunch at Tamsui Old Street?')
  await bot.settle()
  await bot.say(alex, `<@${botId}> plan day 2 lunch in Tamsui`)
  await bot.settle()
  const proposalCard = bot.latest(/^Change proposal/)
  const before = discord.order.length
  const edits: string[] = []
  const channel = await (trip.current().fake.client.channels.fetch(channelId) as Promise<any>)
  const edit = channel.messages.edit.bind(channel.messages)
  channel.messages.edit = async (id: string, body: any) => { edits.push(id); return edit(id, body) }

  await bot.press(alex, proposalCard, 'Apply')
  assert.equal((await http()).accepted?.version, 1)
  assert.equal(discord.order.length, before)
  assert.match(title(proposalCard)!, /^✓ Applied/)
  assert.equal(edits.filter(id => id === proposalCard.id).length, 1, 'the #20 is drawn once, by its button handler, not again by the app hook')
  assert.match(proposalCard.body.embeds[0].description, /^\*\*Applied as version 1 by alex\*\*\n/)
  assert.deepEqual(rows(proposalCard).map(item => item.label), ['Save & finish', 'Open in app'])

  // A Confirm version button from a card posted before the group counted as one: nothing recorded, a private note, the card drawn again.
  const old = interaction('button', `wm:review:version:${trip.tripId}:1`, { channelId, messageId: proposalCard.id }, mia)
  trip.current().fake.emitter.emit('interactionCreate', old.raw)
  await trip.current().connection.idle()
  assert.equal(old.replies.at(-1)!.body.embeds[0].title, 'Confirming is no longer needed')
  assert.equal(old.replies.at(-1)!.body.flags, 64)
  assert.deepEqual((await http()).accepted?.confirmedBy, [])
  assert.equal(discord.order.length, before)
  assert.deepEqual(rows(proposalCard).map(item => item.label), ['Save & finish', 'Open in app'])
  assert.deepEqual(log, [])
})

test('a version card that cannot be posted never fails the app command, is logged, and is posted once when Discord works again', async t => {
  const trip = await startTrip(t)
  const { command, http, discord } = trip
  const proposalId = await appDraft(trip, { card: false })
  const before = discord.order.length
  discord.sendFails = true
  const applied = await command({ kind: 'decide', proposalId, action: 'apply' }, 'apply', mia)
  assert.equal(applied.statusCode, 200, applied.body)
  await trip.current().connection.idle()
  assert.equal((await http()).accepted?.version, 1)
  assert.equal(discord.order.length, before)
  assert.ok(log.some(entry => /could not show the decide/.test(String((entry as unknown[])[0]))), 'the failure is logged')
  const claim = trip.db.prepare('SELECT posted FROM discord_version_posts').all()
  assert.deepEqual(claim.map(row => row.posted), [0], 'the claim was given back, not marked posted')

  discord.sendFails = false
  await trip.restart()
  assert.equal(versionCardsIn(trip.current()).length, 1, 'posted at the next start')
  assert.match(versionCardsIn(trip.current())[0].body.embeds[0].description, /^\*\*.* applied version 1\*\*\n/)
  assert.deepEqual(trip.db.prepare('SELECT posted FROM discord_version_posts').all().map(row => row.posted), [1])
  await trip.restart()
  assert.equal(versionCardsIn(trip.current()).length, 1)
  assert.equal(discord.order.length, before + 1)
  log.length = 0
})

// A member's own change made in the app: applied at once as the next version (nobody presses Apply for it).
async function appChange(trip: Awaited<ReturnType<typeof startTrip>>, key: string, date: string, departAt: string, who = mia): Promise<void> {
  const view = await trip.http()
  const made = await trip.command({
    kind: 'plan', base: { planVersion: view.accepted!.version, memoryRevision: view.memory.revision },
    request: { kind: 'manual', changes: [{ kind: 'retime_day', date, departAt }] },
  }, key, who)
  assert.equal(made.statusCode, 202, made.body)
  await trip.current().connection.idle()
}

test('a change a member makes by hand in the app is applied at once and announced as one version card, once per version, even when the command is retried', async t => {
  const trip = await startTrip(t)
  const { command, http, discord } = trip
  const proposalId = await appDraft(trip, { card: false })
  assert.equal((await command({ kind: 'decide', proposalId, action: 'apply' }, 'a1', mia)).statusCode, 200)
  await trip.current().connection.idle()
  const before = discord.order.length

  await appChange(trip, 'm2', '2026-11-22', '2026-11-22T10:00:00+08:00', alex)
  const view = await http()
  assert.equal(view.accepted?.version, 2)
  assert.deepEqual(view.pending.filter(proposal => proposal.status === 'pending'), [], 'nothing waits for an Apply')
  assert.equal(discord.order.length, before + 1, 'one new card')
  const cards = versionCardsIn(trip.current())
  assert.equal(cards.length, 2)
  assert.equal(cards[0].body.content, 'Itinerary v1 was replaced by version 2.', 'the version before closes')
  assert.equal(cards[1].body.embeds[0].title, 'Itinerary v2')
  assert.equal(cards[1].body.embeds[0].description.split('\n')[0], `**${nameOf(view, alex)} changed the plan · version 2**`)
  assert.match(cards[1].body.embeds[0].description, /Day 3 starts 10:00/)
  assert.deepEqual(rows(cards[1]).map(item => item.label), ['Save & finish', 'Open in app'])

  // The same command again (same key) answers from the stored result and posts nothing; so does a restart.
  await appChangeAgain(trip, 'm2', alex)
  await trip.restart()
  assert.equal(discord.order.length, before + 1)
  assert.equal(versionCardsIn(trip.current()).length, 2)
  assert.deepEqual(log, [])
})

async function appChangeAgain(trip: Awaited<ReturnType<typeof startTrip>>, key: string, who: string) {
  const made = await trip.command({
    kind: 'plan', base: { planVersion: 1, memoryRevision: (await trip.http()).memory.revision },
    request: { kind: 'manual', changes: [{ kind: 'retime_day', date: '2026-11-22', departAt: '2026-11-22T10:00:00+08:00' }] },
  }, key, who)
  assert.equal(made.statusCode, 202, made.body)
  await trip.current().connection.idle()
}

// ---------------------------------------------------------------- closing old cards, stale proposals, restore, warnings

function countEdits(run: Boot): Promise<string[]> {
  const edits: string[] = []
  return (run.fake.client.channels.fetch(channelId) as Promise<any>).then(channel => {
    const edit = channel.messages.edit.bind(channel.messages)
    channel.messages.edit = async (id: string, body: any) => { edits.push(id); return edit(id, body) }
    return edits
  })
}

test('when a new version is made, the earlier version cards close to one line with no buttons, whichever door made it', async t => {
  const trip = await startTrip(t)
  const { bot, command, http, discord } = trip
  const id1 = await appDraft(trip, { card: false })
  assert.equal((await command({ kind: 'decide', proposalId: id1, action: 'apply' }, 'a1', mia)).statusCode, 200)
  await trip.current().connection.idle()
  const v1 = versionCardsIn(trip.current())[0]
  assert.deepEqual(rows(v1).map(item => item.label), ['Save & finish', 'Open in app'])

  // Version 2, a change made by hand in the app.
  await appChange(trip, 'm2', '2026-11-22', '2026-11-22T10:00:00+08:00', alex)
  assert.equal(versionCardsIn(trip.current()).length, 2)
  const v2 = versionCardsIn(trip.current())[1]
  assert.equal(v1.body.content, 'Itinerary v1 was replaced by version 2.')
  assert.deepEqual(v1.body.embeds, [])
  assert.deepEqual(rows(v1), [])
  assert.deepEqual(rows(v2).map(item => item.label), ['Save & finish', 'Open in app'])

  // Version 3, applied with the Discord button on a #20 card.
  await bot.say(alex, `<@${botId}> plan move lunch to 1pm`)
  await bot.settle()
  const proposalCard = bot.latest(/^Change proposal/)
  const edits = await countEdits(trip.current())
  await bot.press(alex, proposalCard, 'Apply')
  assert.equal((await http()).accepted?.version, 3)
  assert.equal(v2.body.content, 'Itinerary v2 was replaced by version 3.')
  assert.deepEqual(v2.body.embeds, [])
  assert.deepEqual(rows(v2), [])
  assert.deepEqual(rows(proposalCard).map(item => item.label), ['Save & finish', 'Open in app'], 'the new version keeps its Save & finish')
  assert.ok(!edits.includes(v1.id), 'a card that is already closed is not drawn again')

  // Version 4 by hand in the app: the #20 of version 3 closes, and the new version has the one live card.
  await appChange(trip, 'm4', '2026-11-22', '2026-11-22T11:00:00+08:00', mia)
  assert.deepEqual(rows(proposalCard), [])
  assert.deepEqual(proposalCard.body.embeds, [])
  assert.equal(proposalCard.body.content, '✓ Applied as version 3, then replaced by version 4.')
  const live = versionCardsIn(trip.current()).at(-1)!
  assert.match(live.body.embeds[0].description, /^\*\*.* changed the plan · version 4\*\*/)
  assert.doesNotMatch(live.body.embeds[0].description, /onfirm|no longer count/)
  // One live version card per trip: the earlier ones are single lines now.
  assert.deepEqual(versionCardsIn(trip.current()).filter(card => card.body.embeds.length).map(card => card.id), [live.id])
  assert.ok(versionCardsIn(trip.current()).filter(card => card !== live).every(card => card.body.content.length < 120))
  assert.deepEqual(rows(live).map(item => item.label), ['Save & finish', 'Open in app'])
  // Nothing closed is drawn again, not by the next command and not after a restart (the closed state is stored).
  const sinceThen = await countEdits(trip.current())
  await command({ kind: 'confirm', planVersion: 4 }, 'c4', ben)
  await trip.current().connection.idle()
  assert.deepEqual([...new Set(sinceThen)], [])
  await trip.restart()
  const afterRestart = await countEdits(trip.current())
  await command({ kind: 'confirm', planVersion: 4 }, 'c4b', alex)
  await trip.current().connection.idle()
  assert.deepEqual([...new Set(afterRestart)], [])
  assert.equal(discord.messages.get(v1.id)!.body.components.length, 0)
  assert.deepEqual(log, [])
})

test('a pending proposal whose #20 is in Discord closes at once when the app removes a place, and a stale Apply gets an honest private answer', async t => {
  const trip = await startTrip(t)
  const { bot, command, http } = trip
  assert.equal((await command({ kind: 'collect', scope: { mode: 'from_now' } }, 'c1')).statusCode, 200)
  await bot.say(mia, 'Lunch at Tamsui Old Street?')
  await bot.settle()
  await bot.say(alex, `<@${botId}> plan day 2 lunch in Tamsui`)
  await bot.settle()
  const card = bot.latest(/^Change proposal/)
  const draft = bot.latest('Plan ready')
  const applyId = buttonOf(card, 'Apply').custom_id
  assert.ok(rows(card).some(item => item.label === 'Keep original'))

  const view = await http()
  const tamsui = view.memory.candidates.find(candidate => candidate.label === 'Tamsui Old Street')!
  const removed = await command({ kind: 'edit_memory', memoryRevision: view.memory.revision, edit: { kind: 'exclude', candidateId: tamsui.id } }, 'remove', ben)
  assert.equal(removed.statusCode, 200, removed.body)
  await trip.current().connection.idle()
  assert.equal((await http()).pending.filter(proposal => proposal.status === 'pending').length, 0)
  assert.equal((await http()).accepted, null, 'no new version exists')
  // Closed at once: no buttons but the link, and the reason in plain words.
  assert.equal(card.body.content, `**Out of date:** the trip changed after this proposal. Mention <@${botId}> to ask again.`)
  assert.deepEqual(card.body.embeds, [])
  assert.deepEqual(rows(card), [])
  assert.equal(title(draft), 'Draft replaced by a newer proposal', 'the #19 closes with it')
  assert.deepEqual(rows(draft), [])

  // Pressing the Apply of the old card (still in someone's client) is answered privately, without pointing at a version that does not exist.
  const click = interaction('button', applyId, { channelId, messageId: card.id }, alex)
  trip.current().fake.emitter.emit('interactionCreate', click.raw)
  await trip.current().connection.idle()
  const answer = click.replies.at(-1)!.body.embeds[0]
  assert.equal(answer.title, 'Out of date')
  assert.doesNotMatch(answer.description, /Refresh this trip|new version/)
  assert.match(answer.description, /mention Waymark to ask for a new proposal/)
  assert.equal((await http()).accepted, null)
  assert.deepEqual(log.filter(entry => !/could not handle interaction/.test(String((entry as unknown[])[0]))), [])
  log.length = 0
})

test('a proposal kept in the app closes its #20 and #19 in Discord at once', async t => {
  const trip = await startTrip(t)
  const { bot, command, http } = trip
  assert.equal((await command({ kind: 'collect', scope: { mode: 'from_now' } }, 'c1')).statusCode, 200)
  await bot.say(mia, 'Lunch at Tamsui Old Street?')
  await bot.settle()
  await bot.say(alex, `<@${botId}> plan day 2 lunch in Tamsui`)
  await bot.settle()
  const card = bot.latest(/^Change proposal/)
  const draft = bot.latest('Plan ready')
  const proposalId = (await http()).pending[0].id
  assert.equal((await command({ kind: 'decide', proposalId, action: 'reject' }, 'keep', ben)).statusCode, 200)
  await trip.current().connection.idle()
  assert.match(card.body.content, /^✕ Kept original/)
  assert.deepEqual(card.body.embeds, [])
  assert.deepEqual(rows(card), [])
  assert.equal(title(draft), '✕ Draft not used · Kept original')
  assert.deepEqual(log, [])
})

test('"go back to the previous version" lists the earlier versions; pressing one restores it at once as the presser, with an applied #20 card', async t => {
  const trip = await startTrip(t)
  const { bot, command, http } = trip
  const id1 = await appDraft(trip)
  assert.equal((await command({ kind: 'decide', proposalId: id1, action: 'apply' }, 'a1', mia)).statusCode, 200)
  await trip.current().connection.idle()
  const day3 = (view: TripView) => view.accepted!.itinerary.days.find(day => day.date === '2026-11-22')!.departAt

  // With one version there is nothing to go back to.
  await bot.say(ben, `<@${botId}> 我覺得舊的 Day 3 比較好，可以改回上一版嗎？`)
  await bot.settle()
  const none = bot.latest('No earlier version to go back to')
  assert.deepEqual(rows(none).map(item => item.label), ['Open version history'])
  assert.match(none.body.embeds[0].description, /^好的，這些是之前的版本，請選一個。/)
  assert.equal(title(trip.current().fake.posted().at(-1)!), 'No earlier version to go back to')

  const originalDay3 = day3(await http())
  await appChange(trip, 'm2', '2026-11-22', '2026-11-22T10:00:00+08:00', alex)
  assert.notEqual(day3(await http()), originalDay3)
  const jobsBefore = trip.db.prepare("SELECT COUNT(*) AS n FROM job_queue WHERE kind LIKE 'plan%'").get()!.n

  await bot.say(ben, `<@${botId}> 我覺得舊的 Day 3 比較好，可以改回上一版嗎？`)
  await bot.settle()
  const card = bot.latest('Go back to an earlier version')
  assert.equal(trip.db.prepare("SELECT COUNT(*) AS n FROM job_queue WHERE kind LIKE 'plan%'").get()!.n, jobsBefore, 'the planner is not asked: nothing was revised')
  const text = card.body.embeds[0].description as string
  assert.match(text, /^好的，這些是之前的版本，請選一個。\n\n\*\*v1\*\* · applied by /)
  assert.doesNotMatch(text, /v2/)
  assert.match(text, /Restores every day of the version you pick; ask Waymark for a change to one day instead\.$/)
  assert.deepEqual(rows(card).map(item => item.label), ['Restore v1', 'Open version history'])
  assert.equal(buttonOf(card, 'Open version history').url, `https://waymark.example.test/trips/${trip.tripId}`)
  assert.equal((await http()).accepted?.version, 2, 'nothing changes until a member presses a button')

  // One press: the whole of version 1 is back as version 3, applied as the presser, with nobody left to press Apply.
  await bot.press(ben, card, 'Restore v1')
  await bot.settle()
  const restored = await http()
  assert.equal(restored.accepted?.version, 3)
  assert.equal(day3(restored), originalDay3)
  assert.deepEqual(restored.pending.filter(proposal => proposal.status === 'pending'), [])
  assert.ok(restored.memory.sources.some(source => source.authorId === ben && /^Manual edit: Restore version 1/.test(source.text)), 'it ran as the member who pressed')
  const proposalCard = bot.latest(/^✓ Applied/)
  assert.match(title(proposalCard)!, /^✓ Applied · Itinerary v3/)
  assert.match(proposalCard.body.embeds[0].description, new RegExp(`^\\*\\*Applied as version 3 by ${nameOf(restored, ben)}\\*\\*\\n↩ \\*\\*Restores version 1\\*\\*`))
  assert.deepEqual(rows(proposalCard).map(item => item.label), ['Save & finish', 'Open in app'])
  const posted = trip.current().fake.posted()
  assert.equal(posted.filter(message => /^✓ Applied/.test(title(message) ?? '')).length, 1, 'one card for the restore')
  assert.equal(posted.filter(message => title(message) === 'Itinerary v3').length, 0, 'and no second card for the same version')
  assert.deepEqual(log, [])
})

test('asking to restore while a draft is waiting applies the restore and closes the draft: its #20 says it is out of date', async t => {
  const trip = await startTrip(t)
  const { bot, command, http } = trip
  const id1 = await appDraft(trip)
  assert.equal((await command({ kind: 'decide', proposalId: id1, action: 'apply' }, 'a1', mia)).statusCode, 200)
  await appChange(trip, 'm2', '2026-11-22', '2026-11-22T10:00:00+08:00', alex)
  await bot.say(alex, `<@${botId}> plan move lunch to 1pm`)
  await bot.settle()
  const first = bot.latest(/^Change proposal/)
  assert.ok(rows(first).some(item => item.label === 'Apply'))

  await bot.say(ben, `<@${botId}> go back to the previous version`)
  await bot.settle()
  await bot.press(ben, bot.latest('Go back to an earlier version'), 'Restore v1')
  await bot.settle()
  assert.deepEqual((await http()).pending.filter(proposal => proposal.status === 'pending'), [], 'nothing is left waiting')
  assert.equal((await http()).accepted?.version, 3)
  const second = bot.latest(/^✓ Applied/)
  assert.notEqual(second.id, first.id)
  assert.match(second.body.embeds[0].description, /↩ \*\*Restores version 1\*\*/)
  assert.equal(first.body.content, `**Out of date:** the trip changed after this proposal. Mention <@${botId}> to ask again.`)
  assert.deepEqual(first.body.embeds, [])
  assert.deepEqual(rows(first), [])
  assert.deepEqual(log, [])
})

test('the #20 card shows the warnings that matter first (a must-go left out by a tie), caps them, and drops them once applied', async t => {
  planWarnings = [
    { code: 'HOURS_UNKNOWN', message: 'Opening hours for Tamsui Old Street are unknown.', stopId: null },
    { code: 'TRAVEL_TIGHT', message: 'Only 5 minutes between two stops on Day 2.', stopId: null },
    { code: 'NOTE', message: 'Lunch is a little late.', stopId: null },
    { code: 'VOTE_TIE', message: 'Alex\'s must-go Taipei 101 was left out: it tied with Ben\'s pick and Day 2 had room for one.', stopId: null },
    { code: 'NOTE', message: 'Remember the ferry timetable.', stopId: null },
    { code: 'NOTE', message: 'Bring cash for the night market.', stopId: null },
  ]
  t.after(() => { planWarnings = [] })
  const trip = await startTrip(t)
  const { bot, command } = trip
  assert.equal((await command({ kind: 'collect', scope: { mode: 'from_now' } }, 'c1')).statusCode, 200)
  await bot.say(mia, 'Lunch at Tamsui Old Street?')
  await bot.settle()
  await bot.say(alex, `<@${botId}> plan day 2 lunch in Tamsui`)
  await bot.settle()
  const card = bot.latest(/^Change proposal/)
  const text = card.body.embeds[0].description as string
  const warned = text.split('\n').filter(line => line.startsWith('⚠ '))
  const noted = text.split('\n').filter(line => line.startsWith('• '))
  // The left-out must-go and the tight travel are warnings, the must-go first; only the routine and plain remarks are notes, two at most.
  assert.deepEqual(warned, [
    "⚠ Alex's must-go Taipei 101 was left out: it tied with Ben's pick and Day 2 had room for one.",
    '⚠ Only 5 minutes between two stops on Day 2.',
  ])
  assert.equal(noted.length, 2)
  assert.doesNotMatch(text, /more notes|\*\*Notes/)
  assert.ok(text.length <= 4096)
  assert.ok(text.split('\n').filter(line => /^`[−~+]`/.test(line)).length <= 4)

  await bot.press(alex, card, 'Apply')
  assert.doesNotMatch(card.body.embeds[0].description, /Taipei 101|⚠/)
  assert.match(title(card)!, /^✓ Applied/)
  assert.deepEqual(log, [])
})

test('the version card of a version applied in the app carries the planner notes, left-out places first', async t => {
  planWarnings = [
    { code: 'HOURS_UNKNOWN', message: 'Opening hours for Tamsui Old Street are unknown.', stopId: null },
    { code: 'VOTE_TIE', message: 'Alex\'s must-go Taipei 101 was left out because of a tie.', stopId: null },
    { code: 'NOTE', message: 'Lunch is a little late.', stopId: null },
    { code: 'NOTE', message: 'Bring cash.', stopId: null },
  ]
  t.after(() => { planWarnings = [] })
  const trip = await startTrip(t)
  const proposalId = await appDraft(trip, { card: false })
  assert.equal((await trip.command({ kind: 'decide', proposalId, action: 'apply' }, 'a1', mia)).statusCode, 200)
  await trip.current().connection.idle()
  const text = versionCardsIn(trip.current())[0].body.embeds[0].description as string
  assert.match(text, /\n\n\*\*Notes\*\*\n• Alex's must-go Taipei 101 was left out because of a tie\.\n• Lunch is a little late\.\n\+\d+ more notes in the app$/)
  assert.deepEqual(log, [])
})

// ---------------------------------------------------------------- one live proposal, one card, one link

// The links to a proposal that a message of the channel carries, as the proposal IDs they point at.
const proposalLinks = (run: Boot) => run.fake.posted().flatMap(message => rows(message).filter(item => /\/proposals\//.test(item.url ?? ''))
  .map(item => String(item.url).split('/proposals/')[1]))

test('a proposal asked for in the app gets its own card; a revision made in the app replaces it, and the old card points to the newest', async t => {
  const trip = await startTrip(t)
  const { http, command, bot } = trip
  const firstId = await appDraft(trip)
  // Nobody asked in Discord, so there is no #19; the proposal still has its card, with the buttons of the decision and one app link.
  const first = bot.latest(/^Change proposal/)
  assert.ok(!trip.current().fake.posted().some(message => title(message) === 'Plan ready'))
  assert.deepEqual(rows(first).map(item => item.label), ['Apply', 'Change it', 'Keep original', 'Open in app'])
  assert.deepEqual(proposalLinks(trip.current()), [firstId])

  const view = await http()
  const revised = await command({
    kind: 'plan', base: { planVersion: 0, memoryRevision: view.memory.revision }, request: { kind: 'revise', instruction: 'Start Day 2 later' }, replacesProposalId: firstId,
  }, 'revise-in-app')
  assert.equal(revised.statusCode, 202, revised.body)
  await bot.settle()
  const pending = (await http()).pending.filter(proposal => proposal.status === 'pending')
  assert.equal(pending.length, 1)
  assert.notEqual(pending[0].id, firstId)
  // The newest proposal has a card in the channel, and the old card sends people to it instead of showing a second look-alike link.
  const live = trip.current().fake.posted().filter(message => /^Change proposal/.test(title(message) ?? '') && rows(message).some(item => item.label === 'Apply'))
  assert.equal(live.length, 1)
  assert.notEqual(live[0].id, first.id)
  assert.equal(first.body.content, `**Replaced by a newer proposal.** Newest: <https://discord.com/channels/${guildId}/${channelId}/${live[0].id}>`)
  assert.deepEqual(rows(first), [])
  assert.deepEqual(proposalLinks(trip.current()), [pending[0].id], 'one link to a proposal in the whole channel, and it is the live one')
  assert.deepEqual(log, [])
})

test('Change it on the proposal card asks for a revision; the new proposal gets the card, the old one is replaced, and #19 only points to the live card', async t => {
  const trip = await startTrip(t)
  const { http, bot } = trip
  assert.equal((await trip.command({ kind: 'collect', scope: { mode: 'from_now' } }, 'c1')).statusCode, 200)
  await bot.say(mia, 'Lunch at Tamsui Old Street?')
  await bot.settle()
  await bot.say(alex, `<@${botId}> plan day 2 lunch in Tamsui`)
  await bot.settle()
  const first = bot.latest(/^Change proposal/)
  const firstDraft = bot.latest('Plan ready')
  assert.deepEqual(rows(firstDraft).map(item => item.label), ['Go to proposal'])
  assert.equal(rows(firstDraft)[0].url, `https://discord.com/channels/${guildId}/${channelId}/${first.id}`)

  // Change it opens the dialog on the proposal card itself; the submit asks for the revision as the member who sent it.
  const open = await bot.press(ben, first, 'Change it')
  assert.equal(open.modals.length, 1)
  assert.equal(open.modals[0].title, 'Edit plan')
  const submit = interaction('modal', open.modals[0].custom_id, { channelId, messageId: first.id }, ben, { instruction: 'Start Day 2 later, at 10:00' })
  trip.current().fake.emitter.emit('interactionCreate', submit.raw)
  await trip.current().connection.idle()
  await bot.settle()
  const pending = (await http()).pending.filter(proposal => proposal.status === 'pending')
  assert.equal(pending.length, 1, 'only one proposal is live')
  const plans = trip.db.prepare("SELECT kind FROM job_queue WHERE kind LIKE 'plan%' ORDER BY created_at").all().map(row => row.kind)
  assert.deepEqual(plans, ['plan.draft', 'plan.revise'])
  const live = trip.current().fake.posted().filter(message => /^Change proposal/.test(title(message) ?? '') && rows(message).some(item => item.label === 'Apply'))
  assert.equal(live.length, 1)
  assert.equal(first.body.content, `**Replaced by a newer proposal.** Newest: <https://discord.com/channels/${guildId}/${channelId}/${live[0].id}>`)
  // Each "Plan ready" card links to the card of its own proposal, and only the live one still does.
  assert.equal(title(firstDraft), 'Draft replaced by a newer proposal')
  assert.deepEqual(rows(firstDraft), [])
  const readyNow = trip.current().fake.posted().filter(message => title(message) === 'Plan ready')
  assert.equal(readyNow.length, 1)
  assert.equal(rows(readyNow[0])[0].url, `https://discord.com/channels/${guildId}/${channelId}/${live[0].id}`)
  assert.deepEqual(proposalLinks(trip.current()), [pending[0].id])

  // Applying the live card collapses it to one short line, with the one app link, and closes the #19 with no link left.
  await bot.press(alex, live[0], 'Apply')
  assert.match(title(live[0])!, /^✓ Applied · Itinerary v1/)
  assert.match(live[0].body.embeds[0].description, /^\*\*Applied as version 1 by alex\*\*\n[^\n]+$/)
  assert.deepEqual(rows(live[0]).map(item => item.label), ['Save & finish', 'Open in app'])
  assert.deepEqual(rows(readyNow[0]), [])
  assert.deepEqual(log, [])
})
