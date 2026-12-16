// A simulated Discord for Waymark. The REAL server runs here (SQLite, job queue, card adapters, OpenRouter, Google Places and Routes);
// only Discord is faked: a fake discord.js client takes member messages and clicks in, and records what the bot posts and edits.
// Agents play the group members through a localhost control API (see README.md). Every event goes to out/transcript.json.
//
//   cd milestone3 && node --env-file=.env --import tsx tools/discord-sim/sim.ts
//
// NEVER connects to Discord: the bot gets a fake client and a fake channel-access table, and sign-in uses the fake OAuth fetch.
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import type { Client } from 'discord.js'
import type { MobileSession, TripView } from '@waymark/contracts'
import { openDatabase } from '../../apps/server/src/db/index.js'
import { connectDiscord, type DiscordConnection } from '../../apps/server/src/discord/wire.js'
import { snowflakeAt } from '../../apps/server/src/discord/server-ports.js'
import { buildServer } from '../../apps/server/src/http/server.js'
import { bearer, discordUsers, fakeDiscord, inviteFor, signIn, testConfig, type Readable } from '../../apps/server/src/http/test-support.js'
import { JobQueue } from '../../apps/server/src/jobs/queue.js'
import { adaptersFromEnv, createMemoryService, type MemoryAdapters } from '../../apps/server/src/memory/index.js'
import { plannerFromEnv, registerPlanner } from '../../apps/server/src/planner/index.js'
import { routesFromEnv } from '../../apps/server/src/routes/env.js'
import { createRouteService } from '../../apps/server/src/routes/service.js'
import { recordProviderAttempts } from '../../apps/server/src/usage/index.js'

const here = dirname(fileURLToPath(import.meta.url))
const { values: flags } = parseArgs({
  options: {
    port: { type: 'string', default: '4100' },
    'trip-name': { type: 'string', default: 'Taipei Fall Trip' },
    timezone: { type: 'string', default: 'Asia/Taipei' },
    'first-date': { type: 'string', default: '2027-01-15' },
    'last-date': { type: 'string', default: '2027-01-17' },
    out: { type: 'string', default: resolve(here, 'out') },
    db: { type: 'string' },
    // Cast, e.g. "alex:Alex,mia:Mia,ben:Ben,yuki:Yuki". The first member creates the trip and is its organizer.
    cast: { type: 'string', default: 'mia:Mia,alex:Alex,ben:Ben,chloe:Chloe' },
    'channel-name': { type: 'string', default: 'taipei-trip' },
    cities: { type: 'string' }, // comma separated
    stay: { type: 'string' },
    pace: { type: 'string' }, // comma separated
    viewer: { type: 'string' }, // written to the transcript meta: whose screen the video shows
    'api-port': { type: 'string' }, // listen the real Waymark HTTP API (and the web app, with --web-dir) on 127.0.0.1
    'web-dir': { type: 'string' }, // the Expo web export to serve from the API origin
    'join-via-api': { type: 'boolean', default: true },
    // No Waymark bot: members' messages are not passed to it and nothing it posts is shown (a plain channel, for a baseline).
    'no-bot': { type: 'boolean', default: false },
  },
})
const outDir = resolve(flags.out!)
const dbPath = resolve(flags.db ?? resolve(outDir, 'sim.sqlite'))
const transcriptPath = resolve(outDir, 'transcript.json')
if (/data[\\/]waymark\.sqlite$/.test(dbPath)) throw new Error('Refusing to use the real data/waymark.sqlite.')

// ---------------------------------------------------------------- the cast

const botId = '900000000000000001'
const guildId = '800000000000000001'
const channelId = '700000000000000001'
const channelName = flags['channel-name']!
type Key = string
const cast: { id: string; key: Key; name: string; role: 'organizer' | 'member' }[] = flags.cast!.split(',').map(item => item.trim()).filter(Boolean).map((item, index) => {
  const [key, name] = item.split(':').map(part => part.trim())
  if (!key || !name) throw new Error(`--cast entries look like key:Name, got "${item}".`)
  return { id: String(410000000000000001n + BigInt(index)), key: key.toLowerCase(), name, role: index === 0 ? 'organizer' as const : 'member' as const }
})
if (cast.length < 2 || new Set(cast.map(member => member.key)).size !== cast.length) throw new Error('--cast needs at least two members with different keys.')
const castBy = (value: unknown) => {
  const wanted = String(value ?? '').toLowerCase()
  const found = cast.find(member => member.key === wanted || member.id === wanted || member.name.toLowerCase() === wanted)
  if (!found) throw new HttpError(400, `Unknown member "${String(value)}". Use one of: ${cast.map(member => member.key).join(', ')}.`)
  return found
}
const nameOf = (id: string) => id === botId ? 'Waymark' : cast.find(member => member.id === id)?.name ?? id

class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

// ---------------------------------------------------------------- state and transcript

type Body = Record<string, any>
type ChannelMessage = { id: string; authorId: string; bot: boolean; content: string; replyTo: string | null; attachments: { url: string; contentType: string | null }[]; body: Body | null; at: number }
type Ephemeral = { id: string; userId: string; body: Body; inReplyToClick: string | null; at: number }
type TranscriptEvent = { t: number; type: string; [key: string]: unknown }

let counter = 0
const fresh = () => String(BigInt(snowflakeAt(Date.now())) + BigInt(++counter))
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value))

const channelMessages = new Map<string, ChannelMessage>()
const channelOrder: string[] = []
const ephemerals = new Map<string, Ephemeral>()
const ephemeralOrder: string[] = []
const history: any[] = [] // raw discord.js-shaped messages, as `channel.messages.fetch` returns them
const events: TranscriptEvent[] = []
const problems: string[] = [] // errors the bot logged
let startedAt = Date.now()
let meta: Record<string, unknown> = {}

function writeTranscript() {
  mkdirSync(outDir, { recursive: true })
  const temporary = transcriptPath + '.tmp'
  writeFileSync(temporary, JSON.stringify({ meta, events }, null, 2))
  renameSync(temporary, transcriptPath)
}
let flushTimer: NodeJS.Timeout | null = null
function scheduleWrite() {
  if (flushTimer) return
  flushTimer = setTimeout(() => { flushTimer = null; try { writeTranscript() } catch (error) { console.error('Could not write the transcript.', error) } }, 150)
}
function record(event: { type: string; [key: string]: unknown }) {
  events.push({ t: Date.now() - startedAt, ...event })
  scheduleWrite()
}

const log = (message: string, error?: unknown) => {
  const line = error ? `${message} ${error instanceof Error ? error.stack ?? error.message : String(error)}` : message
  problems.push(line)
  console.error('[bot]', line)
}

// ---------------------------------------------------------------- the fake discord.js client

const channel = {
  id: channelId, guildId, isTextBased: () => true, isSendable: () => true,
  async send(body: Body) {
    if (flags['no-bot']) return { id: fresh(), channelId }
    const id = fresh()
    const at = Date.now()
    channelMessages.set(id, { id, authorId: botId, bot: true, content: body.content ?? '', replyTo: null, attachments: [], body: clone(body), at })
    channelOrder.push(id)
    history.push({
      id, channelId, guildId, content: body.content ?? '', url: `https://discord.com/channels/${guildId}/${channelId}/${id}`, createdTimestamp: at,
      system: false, author: { id: botId, bot: true }, reference: null, attachments: new Map(), embeds: clone(body.embeds ?? []),
    })
    record({ type: 'bot_post', id, body: clone(body), replyTo: null })
    return { id, channelId }
  },
  messages: {
    async edit(id: string, body: Body) {
      const message = channelMessages.get(id)
      if (!message) throw new Error(`Unknown Message ${id}`)
      message.body = clone(body)
      message.content = body.content ?? ''
      record({ type: 'bot_edit', id, body: clone(body) })
    },
    async fetch(options: { limit: number; before?: string }) {
      const found = history.filter(message => !options.before || BigInt(message.id) < BigInt(options.before))
        .sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? 1 : -1)).slice(0, options.limit)
      return new Map(found.map(message => [message.id, message]))
    },
  },
}
const emitter = new EventEmitter() as EventEmitter & { user: { id: string; tag: string }; channels: unknown; destroyed: boolean; destroy(): Promise<void> }
emitter.user = { id: botId, tag: 'Waymark#0001' }
emitter.channels = { async fetch() { return channel } }
emitter.destroyed = false
emitter.destroy = async () => { emitter.destroyed = true }
const client = emitter as unknown as Client

// What a member's click or dialog submit looks like to the transport, with Discord's rules for who may answer how: deferUpdate +
// editReply edits the clicked message; deferReply + editReply (or reply) makes a private message; followUp makes another one.
// `ephemeral` is true when the clicked message is itself a private reply.
function makeInteraction(kind: 'button' | 'modal', customId: string, userId: string, clicked: { id: string; ephemeral: boolean }, fields: Record<string, string> = {}) {
  let acknowledged = false
  let deferred: 'update' | 'reply' | null = null
  let original: { id: string; ephemeral: boolean } | null = null
  let modal: Body | null = null
  const replies: string[] = []
  const already = () => { if (acknowledged) throw new Error('InteractionAlreadyReplied: the interaction was already acknowledged.') }
  const needAck = () => { if (!acknowledged) throw new Error('InteractionNotReplied: the interaction was not replied to or deferred.') }
  const privateReply = (body: Body) => {
    const id = postEphemeral(userId, body, clicked.id)
    replies.push(id)
    return { id, channelId }
  }
  const editMessage = async (target: { id: string; ephemeral: boolean }, body: Body) => {
    if (target.ephemeral) editEphemeral(target.id, body)
    else await channel.messages.edit(target.id, body)
  }
  const raw = {
    id: fresh(), customId, channelId, guildId, user: { id: userId }, message: { id: clicked.id },
    isButton: () => kind === 'button', isModalSubmit: () => kind === 'modal', isFromMessage: () => kind === 'modal',
    fields: { fields: new Map(Object.entries(fields).map(([key, value]) => [key, { value }])) },
    async deferUpdate() { already(); acknowledged = true; deferred = 'update'; original = clicked },
    async deferReply() { already(); acknowledged = true; deferred = 'reply' },
    async deleteReply() { needAck() },
    async reply(body: Body) { already(); acknowledged = true; original = { id: privateReply(body).id, ephemeral: true } },
    async fetchReply() { if (!original) throw new Error('Unknown Webhook: no reply to fetch.'); return { id: original.id, channelId } },
    async followUp(body: Body) { needAck(); return privateReply(body) },
    async editReply(body: Body) {
      needAck()
      if (!original) {
        original = { id: privateReply(body).id, ephemeral: true }
        return { id: original.id, channelId }
      }
      await editMessage(original, body)
      return { id: original.id, channelId }
    },
    async update(body: Body) { already(); acknowledged = true; deferred = 'update'; original = clicked; await editMessage(clicked, body) },
    async showModal(body: Body) {
      already()
      acknowledged = true
      modal = clone(body)
      record({ type: 'modal_open', userId, messageId: clicked.id, modal: clone(body) })
      pendingModals.set(`${userId}:${clicked.id}`, clone(body))
    },
  }
  return { raw, replies, opened: () => modal, deferred: () => deferred }
}

const pendingModals = new Map<string, Body>()

function postEphemeral(userId: string, body: Body, inReplyToClick: string | null): string {
  const id = fresh()
  ephemerals.set(id, { id, userId, body: clone(body), inReplyToClick, at: Date.now() })
  ephemeralOrder.push(id)
  record({ type: 'ephemeral', id, userId, body: clone(body), inReplyToClick })
  return id
}
// An edit of a private message is a bot_edit with `ephemeral: true` and the owner's `userId` added (the id is the one its `ephemeral` event gave).
function editEphemeral(id: string, body: Body) {
  const message = ephemerals.get(id)
  if (!message) throw new Error(`Unknown ephemeral message ${id}`)
  message.body = clone(body)
  record({ type: 'bot_edit', id, body: clone(body), ephemeral: true, userId: message.userId })
}

// ---------------------------------------------------------------- the real server, wired as index.ts does

mkdirSync(outDir, { recursive: true })
for (const suffix of ['', '-wal', '-shm']) rmSync(dbPath + suffix, { force: true })
rmSync(transcriptPath, { force: true })

for (const key of ['OPENROUTER_API_KEY', 'WAYMARK_MODEL_EXTRACTION', 'WAYMARK_MODEL_PLANNING', 'GOOGLE_PLACES_API_KEY', 'GOOGLE_ROUTES_API_KEY']) {
  if (!process.env[key]?.trim()) throw new Error(`${key} is not set. Start with: node --env-file=.env --import tsx tools/discord-sim/sim.ts`)
}

const db = openDatabase(dbPath)
const queue = new JobQueue(db, { onError: (error, job) => log(`Job ${job.id} (${job.kind}) failed.`, error) })
const real = adaptersFromEnv(process.env)

// The model is the real one. Reading an @mention is a model call that is not a job, so it gets a `job` event of its own for
// "Waymark is thinking…"; extract, ground and summarize happen inside jobs, which are tracked below.
let thinking = 0
let interpretCount = 0
const memoryAdapters: MemoryAdapters = {
  ...real,
  model: real.model && (observe => {
    const model = real.model!(observe)
    return {
      async generate(input) {
        if (input.task !== 'interpret') return model.generate(input)
        const jobId = `interpret-${++interpretCount}`
        thinking++
        record({ type: 'job', jobId, kind: 'interpret', state: 'running' })
        try {
          const result = await model.generate(input)
          record({ type: 'job', jobId, kind: 'interpret', state: 'done' })
          return result
        } catch (error) {
          record({ type: 'job', jobId, kind: 'interpret', state: 'failed', detail: error instanceof Error ? error.message : String(error) })
          throw error
        } finally {
          thinking--
        }
      },
    }
  }),
}
const memory = createMemoryService({ db, queue, adapters: memoryAdapters })
memory.register()
const routesFactory = routesFromEnv(process.env)
const planner = plannerFromEnv({ db, env: process.env, places: memoryAdapters.places, routes: routesFactory ?? undefined })
if (planner) registerPlanner(queue, planner)
const routes = routesFactory ? createRouteService({ db, routes: tripId => routesFactory(recordProviderAttempts(db)(tripId)) }) : undefined
const facts = memoryAdapters.places
  ? (tripId: string) => { const places = memoryAdapters.places!(recordProviderAttempts(db)(tripId, null)); return (placeId: string, date: string, zone: string) => places.facts(placeId, date, zone) }
  : undefined

// Fake Discord OAuth knows these users; fake channel access lets all four read the channel.
for (const member of cast) discordUsers[member.id] = { username: member.key, global_name: member.name }
const readable: Readable = { [channelId]: cast.map(member => member.id) }
// The channel's name is the real one the video shows (fakeChannels would call it channel-<id>).
const channelAccess = { async read(userId: string, id: string) { return readable[id]?.includes(userId) ? { name: channelName } : null } }
const apiPort = flags['api-port'] ? Number(flags['api-port']) : null
const webDir = flags['web-dir'] ? resolve(flags['web-dir']) : null
const apiOrigin = apiPort ? `http://127.0.0.1:${apiPort}` : null
const botConfig = testConfig({ discord: { clientId: 'client-id', clientSecret: 'client-secret', botToken: 'sim-fake-token-never-used' } })
// The bot only builds https links for its cards (Discord refuses other buttons), so it keeps the test https origin; the HTTP server and the
// web app use the local origin.
const config = testConfig({
  discord: { clientId: 'client-id', clientSecret: 'client-secret', botToken: 'sim-fake-token-never-used' },
  // With an API port the app is served from the API's own origin, so the browser needs no CORS and a sign-in redirect lands on it.
  ...(apiOrigin ? { publicUrl: apiOrigin, allowLocalOrigins: true, host: '127.0.0.1', port: apiPort! } : {}),
  ...(webDir ? { webDir } : {}),
})
// The fake Discord checks the redirect_uri against the test public URL; keep it happy when the sim's public URL is the local origin.
const discordFetch = fakeDiscord()
const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  if (apiOrigin && String(input) === 'https://discord.com/api/v10/oauth2/token' && init?.body) {
    const form = new URLSearchParams(String(init.body))
    form.set('redirect_uri', form.get('redirect_uri')!.replace(apiOrigin, 'https://waymark.example.test'))
    return discordFetch(input, { ...init, body: form.toString() })
  }
  return discordFetch(input, init)
}) as typeof fetch
const capabilities = { transcription: false, discordBot: true }
const server = buildServer(db, { config, fetch: fakeFetch, channelAccess, queue, memory, routes, facts, capabilities })

const connection: DiscordConnection = await connectDiscord({ db, server, config: botConfig, channelAccess, client, pollIntervalMs: 500, log })
await connection.reconciled
queue.start()

// Members sign in (fake OAuth), Mia creates the trip for the channel, the others join with the invite.
const sessions = {} as Record<Key, MobileSession>
for (const member of cast) sessions[member.key] = await signIn(server, 'code-' + member.id)
const made = await server.app.inject({
  method: 'POST', url: '/api/v1/trips', headers: { ...bearer(sessions[cast[0]!.key]), 'idempotency-key': 'sim-create' },
  payload: {
    name: flags['trip-name'], channelId, timezone: flags.timezone, firstDate: flags['first-date'], lastDate: flags['last-date'],
    ...(flags.cities || flags.stay || flags.pace ? { details: {
      cities: (flags.cities ?? '').split(',').map(item => item.trim()).filter(Boolean), stay: flags.stay?.trim() || null, flights: null,
      pace: (flags.pace ?? '').split(',').map(item => item.trim()).filter(Boolean),
    } } : {}),
  },
})
if (made.statusCode !== 201) throw new Error('Could not create the trip: ' + made.body)
const tripId = made.json<{ id: string }>().id
for (const member of cast.slice(1)) {
  const joined = await server.app.inject({
    method: 'POST', url: `/api/v1/trips/${tripId}/join`, headers: { ...bearer(sessions[member.key]), 'idempotency-key': 'sim-join-' + member.key }, payload: { invite: inviteFor(db, tripId) },
  })
  if (joined.statusCode !== 200) throw new Error(`${member.name} could not join: ${joined.body}`)
}
const readTripView = async (as: Key = cast[0]!.key) =>
  (await server.app.inject({ url: `/api/v1/trips/${tripId}`, headers: bearer(sessions[as]) })).json<TripView>()

// ---------------------------------------------------------------- transcript meta and job tracking

startedAt = Date.now()
meta = {
  trip: { id: tripId, name: flags['trip-name'], timezone: flags.timezone, firstDate: flags['first-date'], lastDate: flags['last-date'] },
  channel: { id: channelId, name: channelName },
  guild: { id: guildId, name: flags['trip-name'] },
  bot: { id: botId, name: 'Waymark' },
  members: cast.map(member => ({ id: member.id, key: member.key, name: member.name, role: member.role })),
  viewer: flags.viewer ?? cast[0]!.name,
  startedAt,
  providers: {
    model: process.env.WAYMARK_MODEL_EXTRACTION!.trim(), planning: process.env.WAYMARK_MODEL_PLANNING!.trim(),
    places: Boolean(memoryAdapters.places), routes: Boolean(routesFactory),
  },
}
writeTranscript()

// `job` events: queued and running come from watching the queue table; a job's end comes from the queue's own event.
const jobStates = new Map<string, string>()
const jobEvent = (jobId: string, kind: string, state: 'queued' | 'running' | 'done' | 'failed', detail?: string) => {
  if (jobStates.get(jobId) === state) return
  // A job that ended between two looks at the queue still shows how it started.
  if (!jobStates.has(jobId) && (state === 'done' || state === 'failed')) {
    record({ type: 'job', jobId, kind, state: 'queued' })
    record({ type: 'job', jobId, kind, state: 'running' })
  }
  jobStates.set(jobId, state)
  record({ type: 'job', jobId, kind, state, ...(detail ? { detail } : {}) })
}
queue.onFinished(event => {
  if (event.status === 'succeeded') return jobEvent(event.jobId, event.kind, 'done')
  const row = db.prepare('SELECT error FROM job_queue WHERE trip_id = ? AND id = ?').get(event.tripId, event.jobId)
  const message = row?.error ? (JSON.parse(String(row.error)) as { message?: string }).message : undefined
  jobEvent(event.jobId, event.kind, 'failed', message ?? event.status)
})
const jobWatch = setInterval(() => {
  try {
    for (const row of db.prepare(`SELECT id, kind, status, attempt FROM job_queue WHERE status IN ('queued', 'running')`).all()) {
      const id = String(row.id)
      const kind = String(row.kind)
      if (row.status === 'queued') jobEvent(id, kind, 'queued', Number(row.attempt) > 0 ? 'retry' : undefined)
      else if (row.status === 'running') {
        if (!jobStates.has(id)) jobEvent(id, kind, 'queued')
        jobEvent(id, kind, 'running')
      }
    }
  } catch {
    // The database is closing.
  }
}, 150)
jobWatch.unref()

// ---------------------------------------------------------------- rendering for agents

const buttonsOf = (body: Body | null): any[][] => (body?.components ?? []).map((row: any) => row.components ?? [])

const shown = (button: any): string => `${button.emoji?.name ? button.emoji.name + ' ' : ''}${button.label ?? ''}`.trim()

function renderButton(button: any): string {
  const label = shown(button) || '(no label)'
  if (button.url) return `[${label} -> ${button.url}]`
  return `[${label}]${button.disabled ? '(disabled)' : ''}`
}

function renderBody(body: Body | null, indent = '    '): string[] {
  const out: string[] = []
  if (!body) return out
  if (body.content) out.push(...String(body.content).split('\n').map(line => indent + line))
  for (const embed of body.embeds ?? []) {
    out.push(`${indent}EMBED: ${embed.title ?? '(no title)'}${embed.url ? ` <${embed.url}>` : ''}`)
    if (embed.author?.name) out.push(`${indent}  by ${embed.author.name}`)
    if (embed.description) out.push(...String(embed.description).split('\n').map(line => `${indent}  | ${line}`))
    for (const field of embed.fields ?? []) {
      const value = String(field.value ?? '').split('\n')
      out.push(`${indent}  * ${field.name}: ${value[0]}`, ...value.slice(1).map(line => `${indent}      ${line}`))
    }
    if (embed.image?.url) out.push(`${indent}  image: ${embed.image.url}`)
    if (embed.thumbnail?.url) out.push(`${indent}  thumbnail: ${embed.thumbnail.url}`)
    if (embed.footer?.text) out.push(`${indent}  footer: ${embed.footer.text}`)
  }
  for (const row of buttonsOf(body)) if (row.length) out.push(`${indent}buttons: ${row.map(renderButton).join(' ')}`)
  return out
}

function renderMessage(message: ChannelMessage): string {
  const head = `#${message.id} ${nameOf(message.authorId)}${message.bot ? ' (bot)' : ''}${message.replyTo ? ` (reply to #${message.replyTo})` : ''}:`
  const lines = message.bot ? renderBody(message.body) : [...String(message.content).split('\n').map(line => '    ' + line),
    ...message.attachments.map(file => `    attachment: ${file.url}`)]
  return [head, ...lines].join('\n')
}

function renderEphemeral(message: Ephemeral): string {
  return [`#${message.id} (private reply to ${nameOf(message.userId)}${message.inReplyToClick ? `, from a click on #${message.inReplyToClick}` : ''}):`, ...renderBody(message.body)].join('\n')
}

function renderChannel(options: { last?: number; as?: string } = {}): string {
  const ids = options.last ? channelOrder.slice(-options.last) : channelOrder
  const lines = [`# #${channelName} in ${flags['trip-name']} (trip ${tripId}). Members: ${cast.map(member => `${member.key}=${member.name}`).join(', ')}.`]
  lines.push(ids.length ? '' : '(no messages yet)')
  for (const id of ids) lines.push(renderMessage(channelMessages.get(id)!), '')
  const mine = ephemeralOrder.map(id => ephemerals.get(id)!).filter(message => !options.as || message.userId === castBy(options.as).id)
  if (mine.length) {
    lines.push('## Private (ephemeral) replies, visible only to their member')
    for (const message of mine) lines.push(renderEphemeral(message), '')
  }
  return lines.join('\n').trimEnd() + '\n'
}

// What the bot did since event `from`: the messages it posted or changed (as they stand now), private replies, jobs and errors.
// Everything since the last time the caller was told (any say, press, submit or settle), so a job that finished between two calls is not lost.
let reported = 0
let reportedErrors = 0
function changesSince() {
  const slice = events.slice(reported)
  const errors = problems.slice(reportedErrors)
  reported = events.length
  reportedErrors = problems.length
  const posted: string[] = []
  const edited: string[] = []
  const privateIds: string[] = []
  const jobs: string[] = []
  for (const event of slice) {
    if (event.type === 'bot_post') posted.push(String(event.id))
    else if (event.type === 'bot_edit' && !event.ephemeral && !posted.includes(String(event.id)) && !edited.includes(String(event.id))) edited.push(String(event.id))
    else if (event.type === 'ephemeral') privateIds.push(String(event.id))
    else if (event.type === 'job') jobs.push(`${event.kind} ${event.state}${event.detail ? ` (${event.detail})` : ''}`)
  }
  const ephemeralEdits = slice.filter(event => event.type === 'bot_edit' && event.ephemeral).map(event => String(event.id))
  const shownPrivate = [...new Set([...privateIds, ...ephemeralEdits])]
  const text: string[] = []
  for (const id of posted) text.push('NEW ' + renderMessage(channelMessages.get(id)!))
  for (const id of edited) text.push('EDITED ' + renderMessage(channelMessages.get(id)!))
  for (const id of shownPrivate) text.push('PRIVATE ' + renderEphemeral(ephemerals.get(id)!))
  if (jobs.length) text.push('JOBS: ' + jobs.join('; '))
  for (const error of errors) text.push('BOT ERROR: ' + error.split('\n')[0])
  return {
    posted, edited, private: shownPrivate, jobs, errors,
    text: text.length ? text.join('\n') : '(the bot did nothing visible)',
  }
}

// ---------------------------------------------------------------- member actions

function rawMessage(id: string) {
  return history.find(message => message.id === id) ?? null
}

async function say(body: Body) {
  const member = castBy(body.as)
  let text = String(body.text ?? '')
  // "@Waymark" in a member's words is the bot's mention markup, as Discord would store it.
  text = text.replace(/@Waymark\b/gi, `<@${botId}>`)
  if (body.mentionBot && !text.includes(`<@${botId}>`)) text = `<@${botId}> ${text}`
  const replyTo: string | null = body.replyTo ? String(body.replyTo) : null
  if (replyTo && !rawMessage(replyTo)) throw new HttpError(404, `Unknown message ${replyTo} to reply to.`)
  const attachments = (Array.isArray(body.attachments) ? body.attachments : []).map((file: any) =>
    typeof file === 'string' ? { url: file, contentType: null } : { url: String(file.url), contentType: file.contentType ?? null })
  if (!text.trim() && !attachments.length) throw new HttpError(400, 'text is required.')
  const id = fresh()
  const at = Date.now()
  const raw: any = {
    id, channelId, guildId, content: text, url: `https://discord.com/channels/${guildId}/${channelId}/${id}`, createdTimestamp: at, system: false,
    author: { id: member.id, bot: false }, reference: replyTo ? { messageId: replyTo } : null,
    attachments: new Map(attachments.map((file: any, index: number) => [String(index), file])), embeds: [],
    fetchReference: async () => rawMessage(replyTo!),
  }
  history.push(raw)
  channelMessages.set(id, { id, authorId: member.id, bot: false, content: text, replyTo, attachments, body: null, at })
  channelOrder.push(id)
  record({ type: 'message', id, authorId: member.id, content: text, replyTo, attachments })
  if (!flags['no-bot']) emitter.emit('messageCreate', raw)
  return id
}

type Target = { id: string; body: Body; ephemeral: boolean }
function findTarget(messageId: string, as: (typeof cast)[number]): Target {
  const message = channelMessages.get(messageId)
  if (message) {
    if (!message.bot) throw new HttpError(409, `Message ${messageId} is a member's message and has no buttons.`)
    return { id: messageId, body: message.body!, ephemeral: false }
  }
  const private_ = ephemerals.get(messageId)
  if (private_) {
    if (private_.userId !== as.id) throw new HttpError(403, `Message ${messageId} is a private reply to ${nameOf(private_.userId)}; ${as.name} cannot see it.`)
    return { id: messageId, body: private_.body, ephemeral: true }
  }
  throw new HttpError(404, `Unknown message ${messageId}. Read GET /channel for ids.`)
}

function pickButton(body: Body, wanted: string): any {
  const buttons = buttonsOf(body).flat()
  if (!buttons.length) throw new HttpError(409, 'That message has no buttons.')
  const list = buttons.map(button => `${renderButton(button)}${button.custom_id ? ` (${button.custom_id})` : ''}`).join(' ')
  // A vote button reads "Must go 2" (emoji + word + count): the bare word ("Must go", any case) and the emoji press it too.
  const word = (button: any): string => String(button.label ?? '').replace(/\s+\d+$/, '')
  const exact = buttons.filter(button => button.label === wanted || button.custom_id === wanted || shown(button) === wanted || button.emoji?.name === wanted
    || (button.emoji && word(button).toLowerCase() === wanted.toLowerCase()))
  let found = exact
  if (!found.length) {
    const literal = /^\/(.*)\/([a-z]*)$/s.exec(wanted)
    let pattern: RegExp
    try { pattern = literal ? new RegExp(literal[1], literal[2]) : new RegExp(wanted, 'i') } catch { pattern = new RegExp(wanted.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }
    found = buttons.filter(button => pattern.test(shown(button)) || pattern.test(button.custom_id ?? ''))
  }
  if (!found.length) throw new HttpError(404, `No button matches "${wanted}". Buttons: ${list}`)
  if (found.length > 1) throw new HttpError(409, `"${wanted}" matches ${found.length} buttons. Be more specific. Buttons: ${list}`)
  return found[0]
}

function modalFields(modal: Body) {
  return (modal.components ?? []).flatMap((row: any) => row.components ?? []).map((input: any) => ({
    customId: input.custom_id, label: input.label, style: input.style === 2 ? 'paragraph' : 'short', required: Boolean(input.required),
    minLength: input.min_length, maxLength: input.max_length, placeholder: input.placeholder ?? null, value: input.value ?? null,
  }))
}

function describeModal(modal: Body, messageId: string, as: string) {
  const fields = modalFields(modal)
  return {
    customId: modal.custom_id, title: modal.title, fields,
    next: `POST /submit {"as":"${as}","messageId":"${messageId}","customId":"${modal.custom_id}","fields":{${fields.map((field: any) => `"${field.customId}":"..."`).join(',')}}}`,
  }
}

async function press(body: Body) {
  const member = castBy(body.as)
  const target = findTarget(String(body.messageId ?? ''), member)
  const button = pickButton(target.body, String(body.button ?? ''))
  if (button.url) throw new HttpError(409, `"${button.label}" is a link button (${button.url}); it cannot be pressed.`)
  if (button.disabled) throw new HttpError(409, `"${button.label}" is disabled.`)
  record({ type: 'click', userId: member.id, messageId: target.id, customId: button.custom_id, label: button.label ?? '' })
  const shownLabel = shown(button) || String(button.custom_id)
  const click = makeInteraction('button', button.custom_id, member.id, target)
  emitter.emit('interactionCreate', click.raw)
  await connection.idle()
  const modal = click.opened()
  if (modal && body.fields && typeof body.fields === 'object') {
    return submit({ as: body.as, messageId: target.id, customId: modal.custom_id, fields: body.fields })
  }
  const changes = changesSince()
  if (modal) {
    const described = describeModal(modal, target.id, member.key)
    return { ok: true, clicked: button.label, modal: described, ...changes, text: `${member.name} pressed [${shownLabel}] and a dialog opened: "${modal.title}".\n` +
      described.fields.map((field: any) => `  field ${field.customId} (${field.label})${field.value ? ` default "${field.value}"` : ''}`).join('\n') + `\nSubmit it with: ${described.next}` }
  }
  return { ok: true, clicked: button.label, ...changes, text: `${member.name} pressed [${shownLabel}].\n${changes.text}` }
}

async function submit(body: Body) {
  const member = castBy(body.as)
  const messageId = String(body.messageId ?? '')
  const pendingKey = `${member.id}:${messageId}`
  const modal = pendingModals.get(pendingKey)
  const customId = String(body.customId ?? modal?.custom_id ?? '')
  if (!customId) throw new HttpError(400, 'customId is required (no dialog is open for that member and message).')
  if (modal && modal.custom_id !== customId) throw new HttpError(409, `The open dialog is ${modal.custom_id}, not ${customId}.`)
  const given = (body.fields && typeof body.fields === 'object' ? body.fields : {}) as Record<string, unknown>
  const inputs = modal ? modalFields(modal) : []
  const values: Record<string, string> = {}
  for (const [key, value] of Object.entries(given)) {
    const input = inputs.find((item: any) => item.customId === key || item.label === key)
    values[input?.customId ?? key] = String(value)
  }
  // One input and one value under another name (for example "text"): it is that input's value.
  if (inputs.length === 1 && !(inputs[0].customId in values) && Object.keys(given).length === 1) values[inputs[0].customId] = String(Object.values(given)[0])
  for (const input of inputs) {
    if (!(input.customId in values) && input.value) values[input.customId] = String(input.value)
    if (input.required && !String(values[input.customId] ?? '').trim()) throw new HttpError(422, `Field ${input.customId} (${input.label}) is required.`)
  }
  const target = channelMessages.has(messageId) ? { id: messageId, ephemeral: false } : { id: messageId, ephemeral: ephemerals.has(messageId) }
  pendingModals.delete(pendingKey)
  record({ type: 'modal_submit', userId: member.id, messageId, customId, fields: values })
  const submitted = makeInteraction('modal', customId, member.id, target, values)
  emitter.emit('interactionCreate', submitted.raw)
  await connection.idle()
  const changes = changesSince()
  return { ok: true, submitted: customId, fields: values, ...changes, text: `${member.name} submitted the dialog.\n${changes.text}` }
}

async function settle(timeoutMs: number) {
  const deadline = Date.now() + timeoutMs
  const busy = () => Number(db.prepare(`SELECT count(*) AS n FROM job_queue WHERE status IN ('queued', 'running')`).get()!.n) + thinking
  const idleBy = async () => { await Promise.race([connection.idle(), wait(Math.max(0, deadline - Date.now()))]) }
  let settled = false
  let quiet = 0
  for (;;) {
    await idleBy()
    // Two quiet looks in a row: a finished job's announcement starts a moment after the job commits.
    if (busy() === 0) { if (++quiet >= 2) { settled = true; break } } else quiet = 0
    if (Date.now() >= deadline) { settled = busy() === 0; break }
    await wait(quiet ? 60 : 250)
  }
  const changes = changesSince()
  const pending = busy()
  return { settled, pendingJobs: pending, ...changes,
    text: `${settled ? 'Settled.' : `NOT settled after ${timeoutMs} ms (${pending} job(s) or model call(s) still running).`}\n${changes.text}` }
}

// ---------------------------------------------------------------- the control API

const json = (res: ServerResponse, status: number, value: unknown) => {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(value, null, 2) + '\n')
}
const plain = (res: ServerResponse, status: number, text: string) => {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' })
  res.end(text)
}
async function readJson(req: IncomingMessage): Promise<Body> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (!text) return {}
  try { return JSON.parse(text) } catch { throw new HttpError(400, 'The body must be JSON.') }
}

let stopping = false
async function shutdown() {
  if (stopping) return
  stopping = true
  control.close() // frees the port at once, so a new sim can start right after /stop
  clearInterval(jobWatch)
  try {
    if (flushTimer) clearTimeout(flushTimer)
    writeTranscript()
    await connection.close().catch(() => undefined)
    await queue.stop().catch(() => undefined)
    await server.app.close().catch(() => undefined)
    writeTranscript()
  } finally {
    process.exit(0)
  }
}

const control = createServer((req, res) => {
  void (async () => {
    try {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const route = `${req.method} ${url.pathname}`
      if (stopping && route !== 'GET /health') throw new HttpError(503, 'The sim is stopping.')
      switch (route) {
        case 'GET /health': return json(res, 200, { ok: true, trip: tripId, channel: channelId, members: cast.map(member => member.key), events: events.length, thinking, stopping })
        case 'POST /say': {
          const body = await readJson(req)
          const id = await say(body)
          if (body.wait !== false) await connection.idle()
          const changes = changesSince()
          return json(res, 200, { ok: true, messageId: id, ...changes, text: `Posted message #${id}.\n${changes.text}` })
        }
        case 'POST /press': return json(res, 200, await press(await readJson(req)))
        case 'POST /submit': return json(res, 200, await submit(await readJson(req)))
        case 'POST /settle': {
          const body = await readJson(req)
          return json(res, 200, await settle(Number(body.timeoutMs) > 0 ? Number(body.timeoutMs) : 180_000))
        }
        case 'GET /channel': {
          const last = Number(url.searchParams.get('last')) || undefined
          return plain(res, 200, renderChannel({ last, as: url.searchParams.get('as') ?? undefined }))
        }
        case 'GET /channel.json': return json(res, 200, {
          channel: { id: channelId, name: channelName }, bot: { id: botId },
          messages: channelOrder.map(id => channelMessages.get(id)).map(message => ({ ...message, author: nameOf(message!.authorId) })),
          ephemerals: ephemeralOrder.map(id => ephemerals.get(id)),
        })
        // Local only: the member's bearer session, so a browser (the web app) can be signed in as that member. 127.0.0.1 only; never logged.
        case 'GET /session': {
          const member = castBy(url.searchParams.get('as'))
          return json(res, 200, { ok: true, member: member.key, name: member.name, origin: apiOrigin, tripId, session: sessions[member.key] })
        }
        case 'GET /trip': return json(res, 200, await readTripView((url.searchParams.get('as') as Key) || cast[0]!.key))
        case 'GET /transcript': return json(res, 200, { meta, events })
        case 'GET /log': return plain(res, 200, problems.join('\n\n') + (problems.length ? '\n' : ''))
        case 'POST /stop': {
          json(res, 200, { ok: true, transcript: transcriptPath, events: events.length })
          setImmediate(() => { void shutdown() })
          return
        }
        default: throw new HttpError(404, `No route ${route}. Routes: POST /say /press /submit /settle /stop, GET /channel /channel.json /trip /session /transcript /log /health`)
      }
    } catch (error) {
      if (error instanceof HttpError) return json(res, error.status, { ok: false, error: error.message, text: 'ERROR: ' + error.message })
      console.error('[control]', error)
      return json(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error), text: 'ERROR: ' + String(error) })
    }
  })()
})
control.requestTimeout = 0
control.headersTimeout = 0
await new Promise<void>((resolveListen, reject) => {
  control.once('error', reject)
  control.listen(Number(flags.port), '127.0.0.1', resolveListen)
})
if (apiPort) {
  await server.app.listen({ host: '127.0.0.1', port: apiPort })
  console.log(`Waymark HTTP API${webDir ? ' and web app' : ''} on ${apiOrigin}`)
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void shutdown() })
process.on('uncaughtException', error => { log('Uncaught exception.', error) })
process.on('unhandledRejection', error => { log('Unhandled rejection.', error) })

console.log(`Discord sim ready: trip "${flags['trip-name']}" (${tripId}) in #${channelName}. Control API on http://127.0.0.1:${flags.port}`)
console.log(`Members: ${cast.map(member => `${member.key}=${member.id}`).join(' ')}  bot=${botId}`)
console.log(`Transcript: ${transcriptPath}  Database: ${dbPath}`)
console.log(`Providers: model=${(meta.providers as any).model} planning=${(meta.providers as any).planning} places=${(meta.providers as any).places} routes=${(meta.providers as any).routes}`)
if (!existsSync(transcriptPath)) writeTranscript()
