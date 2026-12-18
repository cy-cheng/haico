import { travelHandler } from '../planner/travel-job.js'
import type { RoutesPort } from '@waymark/contracts'
import type { DatabaseSync } from 'node:sqlite'
import Fastify from 'fastify'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { Actor, ChannelInfo, Me, MobileSession, TripPort } from '@waymark/contracts'
import { allowAnyChannel, authorizeUrl, channelCheckUnavailable, discordChannelAccess, discordIdentity, type ChannelAccess } from '../auth/discord.js'
import {
  authenticateSession, beginLogin, consumeLogin, exchangeCode, findMember, issueCode, purgeExpired, revokeSession, signingSecret, upsertUser,
} from '../auth/store.js'
import { localConfig, type ServerConfig } from '../config.js'
import { JobFailure, JobQueue } from '../jobs/queue.js'
import type { MemoryService, MessageEvents, RequestPort } from '../memory/index.js'
import { toCalendar } from '../review/calendar.js'
import { getAccepted, memberTrip, TripError } from '../review/service.js'
import { readModes, type RouteService } from '../routes/service.js'
import { verifyCalendarLink } from '../trip/calendar-link.js'
import { appendChat } from '../chat/index.js'
import { readTrip } from '../db/index.js'
import type { FactsLookup } from '../planner/facts.js'
import { readNewTrip } from '../trip/lifecycle.js'
import { invitePattern } from '../trip/invite.js'
import { createReadGuard } from '../trip/read-guard.js'
import { createTripService, type LocalTripPort } from '../trip/service.js'
import { readCapabilities, type Capabilities } from './capabilities.js'
import { readCommand } from './commands.js'
import {
  appleAppSiteAssociation, assetLinks, newTripPage, openInAppPage, page, pageSecurityHeaders, validDiscordId, validLinkId,
} from './links.js'
import { createWebApp } from './web.js'
import { createRateLimiter } from './rate-limit.js'
import { setupServer } from './setup.js'

export type DemoSession = { memberId: string; expiresAt: number }

export type ServerDeps = {
  config: ServerConfig
  // Times legs for `set_travel`. Without it the trip still switches mode and its legs are shown in it, with unknown times.
  travelRoutes?: (tripId: string, jobId: string) => RoutesPort | undefined
  // Used for every call to Discord. Tests pass a fake that serves the token and user endpoints.
  fetch?: typeof fetch
  // Decides who may create or join a trip for a Discord channel. Defaults from the config.
  channelAccess?: ChannelAccess
  // Fixed bearer tokens for the seeded demo members. Only for local preview and tests.
  demoSessions?: ReadonlyMap<string, DemoSession>
  // Where background jobs are stored. The caller registers handlers on it and starts its worker.
  queue?: JobQueue
  // Serves GET /trips/{t}/routes and lets plan/manual accept choose_route. Without it both stay unavailable.
  routes?: RouteService
  // Opening hours for manual changes (proposal warnings). Without it they get no hours check. Index.ts passes the Places adapter.
  facts?: (tripId: string) => FactsLookup | undefined
  // Place search and message ingestion. Without it the places route answers 422 UNSUPPORTED_COMMAND.
  memory?: MemoryService
  // What only start-up knows (a transcription adapter, a running Discord gateway) for GET /api/v1/capabilities.
  capabilities?: Partial<Pick<Capabilities, 'transcription' | 'discordBot'>>
  now?: () => number
}

// Called around every command that reaches `trips.run`, from the HTTP API and from the Discord bot alike. `before` hooks finish first and
// cannot refuse the command (a throw is logged); `after` hooks run once it succeeded, without holding the answer back.
// `result` is what the command returned, in `after` hooks only (a job reference for an async command).
export type RunHook = (event: { actor: Actor; tripId: string; command: { kind: string; [field: string]: unknown }; result?: unknown }) => Promise<void>
export type RunHooks = { before: Set<RunHook>; after: Set<RunHook> }
// Called once a trip has been created for a Discord channel (the channel was just linked), without holding the answer back. A throw is
// logged and never fails the creation. A retried creation (same key) calls it again, so a hook must be safe to repeat.
export type LinkHook = (event: { tripId: string; channelId: string }) => Promise<void>

export type WaymarkServer = {
  app: FastifyInstance; queue: JobQueue; config: ServerConfig
  runHooks: RunHooks
  linkHooks: Set<LinkHook>
  // `onMessage` and `searchPlaces` are present when a memory service was passed in.
  trips: LocalTripPort & Partial<Pick<TripPort, 'onMessage' | 'searchPlaces'> & MessageEvents & RequestPort>
}

// The HTTP status for a JobFailure that reaches the error handler directly (thrown by a handler's `validate`, which runs in the request).
const jobFailureStatus: Record<string, number> = {
  UNAUTHENTICATED: 401, FORBIDDEN: 403, NOT_FOUND: 404, INVALID_INPUT: 422, UNSUPPORTED_COMMAND: 422, INFEASIBLE: 422, MEDIA_UNAVAILABLE: 422,
  STALE_BASE: 409, ALREADY_DECIDED: 409, KEY_REUSED: 409, IMPORT_NOT_RETRYABLE: 409, CHANNEL_ALREADY_BOUND: 409,
  UPSTREAM_UNAVAILABLE: 502, CHANNEL_CHECK_UNAVAILABLE: 503, AUTH_NOT_CONFIGURED: 503,
}

// Response header with the ISO time at which the caller's session ends. Sliding sessions move it forward as they are used.
export const sessionExpiryHeader = 'X-Session-Expires-At'

const loopbackOrigin = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d{1,5})?$/

function originAllowed(origin: string, config: ServerConfig): boolean {
  return origin === new URL(config.publicUrl).origin || config.allowedOrigins.includes(origin)
    || (config.allowLocalOrigins && loopbackOrigin.test(origin))
}

function cookie(req: FastifyRequest, name: string): string | null {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [key, ...value] = part.trim().split('=')
    if (key === name) return value.join('=')
  }
  return null
}

function string(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function idempotencyKey(req: FastifyRequest): string {
  const key = req.headers['idempotency-key']
  if (typeof key !== 'string' || !/^[\x21-\x7E]{1,200}$/.test(key)) {
    throw new TripError(422, 'INVALID_INPUT', 'Supply an Idempotency-Key for this operation.')
  }
  return key
}

function browserPage(reply: FastifyReply, status: number, html: string) {
  return reply.code(status).headers(pageSecurityHeaders).type('text/html; charset=utf-8').send(html)
}

export function buildServer(db: DatabaseSync, deps: ServerDeps): WaymarkServer {
  const { config } = deps
  const now = deps.now ?? Date.now
  const http = deps.fetch ?? fetch
  setupServer(db)
  const queue = deps.queue ?? new JobQueue(db, { now })
  // Switching how the whole trip travels needs no model, so every server offers it.
  if (!queue.has('set_travel')) queue.register('set_travel', travelHandler({ db, routes: deps.travelRoutes }))
  const channelAccess = deps.channelAccess ?? (config.devSessions ? allowAnyChannel
    : config.discord.botToken ? discordChannelAccess(config.discord.botToken, http) : channelCheckUnavailable)
  // A planning job that ends without a result says so in the trip's chat (the ones that end with one write it themselves, in the same
  // transaction as the result). A cancelled job after its trip was deleted writes nothing.
  const planningKinds = ['plan.draft', 'plan.revise', 'answer', 'suggest', 'set_travel']
  queue.onFinished(event => {
    if (!planningKinds.includes(event.kind) || event.status === 'succeeded') return
    if (event.status === 'cancelled') {
      appendChat(db, event.tripId, { kind: 'status', jobId: event.jobId, state: 'cancelled' }, now)
      return
    }
    const row = db.prepare('SELECT error FROM job_queue WHERE trip_id = ? AND id = ?').get(event.tripId, event.jobId)
    const error = row?.error ? JSON.parse(String(row.error)) as { code?: string; message?: string } : {}
    appendChat(db, event.tripId, { kind: 'status', jobId: event.jobId, state: 'failed',
      error: { code: error.code ?? 'INTERNAL', message: error.message ?? 'The planning request failed.' } }, now)
  })
  const trips: WaymarkServer['trips'] = Object.assign(createTripService({ db, queue, channelAccess, now, facts: deps.facts,
    routes: deps.travelRoutes ? tripId => deps.travelRoutes!(tripId, 'manual-edit') : undefined }), deps.memory?.port)
  const runHooks: RunHooks = { before: new Set(), after: new Set() }
  const runCommand = trips.run
  trips.run = (async (actor: Actor, tripId: string, command: { kind: string }, ...rest: unknown[]) => {
    const event = { actor, tripId, command: command as never }
    const report = (error: unknown) => console.error('A command hook failed:', error)
    for (const hook of [...runHooks.before]) await hook(event).catch(report)
    const result = await (runCommand as (...args: unknown[]) => Promise<unknown>)(actor, tripId, command, ...rest)
    for (const hook of [...runHooks.after]) void hook({ ...event, result }).catch(report)
    return result
  }) as typeof trips.run
  const linkHooks = new Set<LinkHook>()
  const createTripFor = trips.create
  trips.create = (async (...args: Parameters<typeof createTripFor>) => {
    const info = await createTripFor(...args)
    for (const hook of [...linkHooks]) {
      void Promise.resolve().then(() => hook({ tripId: info.id, channelId: info.channelId }))
        .catch(error => console.error('A trip link hook failed:', error))
    }
    return info
  }) as typeof trips.create
  const secret = signingSecret(db, config.signingSecret)
  const redirectUri = config.publicUrl + '/api/v1/auth/discord/callback'
  const secure = new URL(config.publicUrl).protocol === 'https:'

  // Present when WAYMARK_WEB_DIR is set: the Expo web export, served from the public origin.
  const web = config.webDir ? createWebApp(config.webDir) : null
  // When each request's session ends (a demo token's fixed end, or a Discord session's sliding one), for the response header.
  const sessionEnds = new WeakMap<FastifyRequest, number>()

  const app: FastifyInstance = Fastify({ bodyLimit: 64 * 1024, routerOptions: { maxParamLength: 200 } })
  // An empty body with a JSON content type is the same as no body. A body that is not JSON is a 400.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    if (body === '') return done(null, undefined)
    try {
      done(null, JSON.parse(String(body)))
    } catch {
      done(Object.assign(new Error('Invalid JSON.'), { statusCode: 400 }), undefined)
    }
  })

  app.addHook('onRequest', async (req, reply) => {
    reply.header('Cache-Control', 'no-store')
    const origin = req.headers.origin
    if (origin) {
      if (!originAllowed(origin, config)) throw new TripError(403, 'FORBIDDEN', 'This browser origin is not allowed to use the trip server.')
      reply.header('Access-Control-Allow-Origin', origin).header('Vary', 'Origin')
      reply.header('Access-Control-Allow-Headers', 'Authorization, Content-Type, Idempotency-Key')
      reply.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
      reply.header('Access-Control-Expose-Headers', sessionExpiryHeader)
    }
  })
  // Every response to a signed-in request says when the session now ends, so the app need not call /me to learn it.
  app.addHook('onSend', async (req, reply) => {
    const ends = sessionEnds.get(req)
    if (ends !== undefined) reply.header(sessionExpiryHeader, new Date(ends).toISOString())
  })
  app.options('/*', async (_req, reply) => reply.code(204).send())
  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof TripError) return reply.code(error.status).send(error.body())
    if (error instanceof JobFailure) {
      const status = jobFailureStatus[error.code] ?? 500
      if (status === 500) console.error('Unhandled job failure:', error)
      return reply.code(status).send({
        error: { code: status === 500 ? 'INTERNAL' : error.code, message: status === 500 ? 'The trip server could not complete the request.' : error.message,
          ...(error.options.current && { current: error.options.current }) },
      })
    }
    const status = typeof error === 'object' && error && 'statusCode' in error ? Number(error.statusCode) : 500
    if (status >= 400 && status < 500) {
      return reply.code(status).send({ error: { code: 'INVALID_INPUT', message: 'The request could not be read.' } })
    }
    console.error('Unhandled request error:', error)
    return reply.code(500).send({ error: { code: 'INTERNAL', message: 'The trip server could not complete the request.' } })
  })
  // With a web export configured, any other GET is the web app: a file from the export, or index.html for a route of the app.
  app.setNotFoundHandler((req, reply) => {
    if (web?.handles(req) && web.send(req, reply)) return reply
    return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Route not found.' } })
  })
  app.get('/health', async () => ({ status: 'ok' }))
  // Public: it names no trip or member. The app asks before sign-in to know whether Discord login is on.
  app.get('/api/v1/capabilities', async (): Promise<Capabilities> =>
    readCapabilities({ config, queue, memory: deps.memory, routes: deps.routes, extra: deps.capabilities }))

  function bearer(req: FastifyRequest): string | null {
    return /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1] ?? null
  }

  function memberId(req: FastifyRequest): string {
    const token = bearer(req)
    const demo = token ? deps.demoSessions?.get(token) : undefined
    // A demo token ends at a fixed time. A Discord session slides: this call may extend it (at most once an hour).
    const session = demo ? (demo.expiresAt > now() ? { memberId: demo.memberId, expiresAt: demo.expiresAt } : null)
      : token ? authenticateSession(db, token, now()) : null
    if (!session) throw new TripError(401, 'UNAUTHENTICATED', 'Sign in with Discord to continue.')
    sessionEnds.set(req, session.expiresAt)
    return session.memberId
  }

  function actor(req: FastifyRequest): Actor {
    return { memberId: memberId(req) }
  }

  // Membership is checked by the trip service. On top of it the person must still be able to read the trip's Discord channel,
  // or every trip route answers 403 (spec §2, flow A-2). A recent yes is remembered briefly; a command always asks again.
  // The seeded demo tokens belong to no Discord account, so the local preview skips the check as it always has.
  const readGuard = createReadGuard(channelAccess, now)
  // The real channel, also for an archived trip (whose `channel_id` column is released, see boundChannel).
  const channelOf = db.prepare(`SELECT json_extract(snapshot, '$.trip.channelId') AS channel_id FROM trips WHERE id = ?`)
  async function mustRead(req: FastifyRequest, tripId: string, fresh = false): Promise<void> {
    const token = bearer(req)
    if (token && deps.demoSessions?.has(token)) return
    const row = channelOf.get(tripId)
    if (row) await readGuard.mustRead(actor(req), String(row.channel_id), fresh)
  }
  // Membership first, so a stranger learns nothing about the channel, then channel access, then the read itself.
  async function guardedRead<T>(req: FastifyRequest, tripId: string, work: () => Promise<T> | T): Promise<T> {
    memberTrip(db, tripId, memberId(req))
    await mustRead(req, tripId)
    return work()
  }

  // ---- Sign in with Discord (PKCE) ----
  const authBase = '/api/v1/auth'
  // Starting a login writes a row for an anonymous visitor, so it is limited per client address: a burst of 20, then one every 3 s.
  // Behind a reverse proxy every request shares the proxy's address, which makes this a limit on the whole server instead.
  const loginStarts = createRateLimiter({ capacity: 20, refillMs: 3000, now })
  // Rows of logins nobody finished go on a timer too, not only when the next login starts.
  purgeExpired(db, now())
  const purgeTimer = setInterval(() => { try { purgeExpired(db, now()) } catch (error) { console.error('Could not purge expired sign-in rows:', error) } }, 10 * 60 * 1000)
  purgeTimer.unref()
  app.addHook('onClose', async () => { clearInterval(purgeTimer) })
  app.get(authBase + '/discord', async (req, reply) => {
    const query = req.query as Record<string, unknown>
    const state = string(query.state)
    const challenge = string(query.code_challenge)
    if (!state || !/^[A-Za-z0-9._~-]{16,200}$/.test(state) || !challenge || !/^[A-Za-z0-9_-]{43}$/.test(challenge)
      || query.code_challenge_method !== 'S256') {
      throw new TripError(422, 'INVALID_INPUT', 'Send state, a 43-character code_challenge and code_challenge_method=S256.')
    }
    if (!config.discord.clientId || !config.discord.clientSecret) {
      throw new TripError(503, 'AUTH_NOT_CONFIGURED', 'Discord sign-in is not configured on this server.')
    }
    // Where the browser lands after Discord. `web` is always the public origin's own /auth/callback: a caller cannot name another address.
    if (query.return !== undefined && query.return !== 'app' && query.return !== 'web') {
      throw new TripError(422, 'INVALID_INPUT', 'return must be app or web.')
    }
    const returnTo = query.return === 'web' ? 'web' : 'app'
    const turn = loginStarts.take(req.ip)
    if (!turn.ok) {
      reply.header('Retry-After', String(Math.ceil(turn.retryAfterMs / 1000)))
      throw new TripError(429, 'RATE_LIMITED', 'Too many sign-in attempts. Wait a moment and try again.')
    }
    const login = beginLogin(db, { appState: state, challenge, now: now(), returnTo })
    return reply
      .header('Set-Cookie', `waymark_login=${login.binding}; Path=${authBase}; Max-Age=600; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`)
      .redirect(authorizeUrl({ clientId: config.discord.clientId, redirectUri, state: login.oauthState }), 302)
  })

  app.get(authBase + '/discord/callback', async (req, reply) => {
    const query = req.query as Record<string, unknown>
    const oauthState = string(query.state)
    const binding = cookie(req, 'waymark_login')
    reply.header('Set-Cookie', `waymark_login=; Path=${authBase}; Max-Age=0; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`)
    const login = oauthState && binding ? consumeLogin(db, { oauthState, binding, now: now() }) : null
    // Without a state tied to this browser, nothing is safe to hand back to the app: end the flow here.
    if (!login) {
      return browserPage(reply, 400, page('Sign-in link expired', '<h1>This sign-in link has expired</h1><p>Close this page and start again from the Waymark app.</p>'))
    }
    const landing = login.returnTo === 'web' ? config.publicUrl + '/auth/callback' : 'waymark://auth/callback'
    const back = (params: Record<string, string>) =>
      reply.redirect(landing + '?' + new URLSearchParams({ state: login.appState, ...params }).toString(), 302)
    const code = string(query.code)
    if (query.error !== undefined || !code || !config.discord.clientId || !config.discord.clientSecret) return back({ error: 'access_denied' })
    try {
      const member = await discordIdentity({
        fetch: http, clientId: config.discord.clientId, clientSecret: config.discord.clientSecret, code, redirectUri,
      })
      return back({ code: transactionIssue(member, login.challenge) })
    } catch (error) {
      console.error('Discord sign-in failed:', error instanceof Error ? error.message : error)
      return back({ error: 'access_denied' })
    }
  })

  function transactionIssue(member: { id: string; name: string }, challenge: string): string {
    upsertUser(db, member, now())
    return issueCode(db, { memberId: member.id, challenge, now: now() })
  }

  // /auth/exchange is the same endpoint under the name the web app uses; /auth/mobile/exchange stays for the phone app.
  const exchange = async (req: FastifyRequest): Promise<MobileSession> => {
    const body = req.body as Record<string, unknown> | undefined
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !['code', 'code_verifier'].includes(key))
      || typeof body.code !== 'string' || body.code.length > 200
      || typeof body.code_verifier !== 'string' || !/^[A-Za-z0-9._~-]{43,128}$/.test(body.code_verifier)) {
      throw new TripError(422, 'INVALID_INPUT', 'Send code and code_verifier.')
    }
    const session = exchangeCode(db, { code: body.code, verifier: body.code_verifier, now: now() })
    if (!session) throw new TripError(401, 'UNAUTHENTICATED', 'The sign-in code is invalid, used or expired. Sign in again.')
    return { tokenType: 'Bearer', accessToken: session.accessToken, expiresAt: new Date(session.expiresAt).toISOString() }
  }
  app.post(authBase + '/mobile/exchange', exchange)
  app.post(authBase + '/exchange', exchange)

  app.post(authBase + '/logout', async (req, reply) => {
    const token = bearer(req)
    if (token && deps.demoSessions?.has(token)) memberId(req)
    else if (!token || !revokeSession(db, token, now())) throw new TripError(401, 'UNAUTHENTICATED', 'This session has already ended.')
    return reply.code(204).send()
  })

  // ---- Trips ----
  const api = '/api/v1'
  app.get(api + '/me', async (req): Promise<Me> => {
    const member = findMember(db, memberId(req))
    if (!member) throw new TripError(403, 'FORBIDDEN', 'You are not a member of any trip.')
    return { ...member, expiresAt: new Date(sessionEnds.get(req)!).toISOString() }
  })

  // What the create-trip screen shows in place of a raw channel ID. Names come from Discord through the bot token, and only for a person
  // who can read the channel, so the answer is also the access check. A recent answer is reused for a minute.
  const channelNames = new Map<string, { until: number; info: ChannelInfo }>()
  app.get<{ Params: { channelId: string } }>(api + '/channels/:channelId', async (req): Promise<ChannelInfo> => {
    const who = actor(req)
    const { channelId } = req.params
    if (!validDiscordId(channelId)) throw new TripError(422, 'INVALID_INPUT', 'That is not a Discord channel ID.')
    const bound = db.prepare('SELECT id FROM trips WHERE channel_id = ?').get(channelId)
    const tripOf = bound && readTrip(db, String(bound.id))?.members.some(member => member.id === who.memberId) ? String(bound!.id) : undefined
    const ownership = { hasTrip: Boolean(bound), ...(tripOf && { tripId: tripOf }) }
    const key = who.memberId + '\u0000' + channelId
    const cached = channelNames.get(key)
    if (cached && cached.until > now()) return { ...cached.info, ...ownership }
    let access: Awaited<ReturnType<ChannelAccess['read']>>
    try {
      access = await channelAccess.read(who.memberId, channelId)
    } catch (error) {
      if (!(error instanceof TripError) || error.code !== 'CHANNEL_CHECK_UNAVAILABLE' || config.discord.botToken) throw error
      return { channelId, name: null, guildName: null, canRead: null, resolved: false, ...ownership,
        note: 'This server has no Discord bot token, so it can show only the channel ID and cannot check that you can read it.' }
    }
    const info: ChannelInfo = access
      ? { channelId, name: access.name ?? null, guildName: access.guildName ?? null, canRead: true, resolved: Boolean(access.name), ...ownership,
        ...(!access.name && { note: 'Discord channel names are not available on this server. Only the channel ID is shown.' }) }
      : { channelId, name: null, guildName: null, canRead: false, resolved: true, ...ownership }
    if (info.resolved) {
      channelNames.set(key, { until: now() + 60_000, info })
      if (channelNames.size > 1000) channelNames.delete(channelNames.keys().next().value!)
    }
    return info
  })
  app.get(api + '/trips', async req => trips.list(actor(req)))
  app.post(api + '/trips', async (req, reply) => {
    const who = actor(req)
    const key = idempotencyKey(req)
    return reply.code(201).send(await trips.create(who, readNewTrip(req.body), key))
  })
  // The invite token comes from the body (`{"invite": "…"}`) or the query (`?invite=…`). Without the current one the answer is 403 INVITE_INVALID.
  app.post<{ Params: { id: string }; Querystring: { invite?: unknown } }>(api + '/trips/:id/join', async req => {
    const who = actor(req)
    const key = idempotencyKey(req)
    const body = req.body
    if (body !== undefined && (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(name => name !== 'invite'))) {
      throw new TripError(422, 'INVALID_INPUT', 'Send the invite token as {"invite": "…"} or ?invite=….')
    }
    const invite = (body as { invite?: unknown } | undefined)?.invite ?? req.query.invite
    if (invite !== undefined && typeof invite !== 'string') throw new TripError(422, 'INVALID_INPUT', 'The invite token must be a string.')
    return trips.join(who, req.params.id, key, invite)
  })
  app.get<{ Params: { id: string } }>(api + '/trips/:id', async req => guardedRead(req, req.params.id, () => trips.view(actor(req), req.params.id)))
  app.get<{ Params: { id: string; proposal: string } }>(api + '/trips/:id/proposals/:proposal', async req =>
    guardedRead(req, req.params.id, () => trips.proposal(actor(req), req.params.id, req.params.proposal)))
  // The shared AI chat, newest last: the newest `limit` entries (default 50, at most 100), or the ones just before the entry id in `before`.
  app.get<{ Params: { id: string }; Querystring: { before?: string; limit?: string } }>(api + '/trips/:id/chat', async req =>
    guardedRead(req, req.params.id, () => {
      const { before, limit } = req.query
      if ((before !== undefined && !/^[1-9]\d{0,12}$/.test(before)) || (limit !== undefined && !/^[1-9]\d{0,3}$/.test(limit))) {
        throw new TripError(422, 'INVALID_INPUT', 'before is an entry id and limit is a number from 1 to 100.')
      }
      return trips.chat(actor(req), req.params.id, { ...(before && { before: Number(before) }), ...(limit && { limit: Number(limit) }) })
    }))
  app.get<{ Params: { id: string; job: string } }>(api + '/trips/:id/jobs/:job', async req =>
    guardedRead(req, req.params.id, () => trips.job(actor(req), req.params.id, req.params.job)))
  app.get<{ Params: { id: string }; Querystring: { q?: string } }>(api + '/trips/:id/places/search', async req => {
    const who = actor(req)
    return guardedRead(req, req.params.id, async () => {
      if (!deps.memory) {
        await trips.view(who, req.params.id)
        throw new TripError(422, 'UNSUPPORTED_COMMAND', 'Place search is not available on this server.')
      }
      return deps.memory.searchPlaces(who, req.params.id, typeof req.query.q === 'string' ? req.query.q : '')
    })
  })
  app.post<{ Params: { id: string } }>(api + '/trips/:id/commands', async (req, reply) => {
    const who = actor(req)
    await trips.view(who, req.params.id)
    // Before anything is read or written: someone who lost the channel changes nothing. Leaving is the way out for exactly that person, so
    // it asks only for membership.
    const kind = (req.body as { kind?: unknown } | undefined)?.kind
    if (kind !== 'leave_trip') await mustRead(req, req.params.id, true)
    const key = idempotencyKey(req)
    const command = readCommand(req.body, { routes: Boolean(deps.routes) })
    const result = await trips.run(who, req.params.id, command as never, key)
    return 'jobId' in result ? reply.code(202).send(result) : result
  })
  // Version history: who accepted what and when, newest first, and one version in full. Members only, like the rest of the trip.
  app.get<{ Params: { id: string } }>(api + '/trips/:id/versions', async req =>
    guardedRead(req, req.params.id, () => trips.versions(actor(req), req.params.id)))
  app.get<{ Params: { id: string; version: string } }>(api + '/trips/:id/versions/:version', async req =>
    guardedRead(req, req.params.id, () => {
      if (!/^[1-9]\d{0,8}$/.test(req.params.version)) throw new TripError(422, 'INVALID_INPUT', 'Choose an accepted version.')
      return trips.acceptedVersion(actor(req), req.params.id, Number(req.params.version))
    }))
  app.get<{ Params: { id: string }; Querystring: { version?: string } }>(api + '/trips/:id/calendar.ics', async (req, reply) => {
    const view = memberTrip(db, req.params.id, memberId(req))
    await mustRead(req, req.params.id)
    if (!/^[1-9]\d*$/.test(req.query.version ?? '') || !Number.isSafeInteger(Number(req.query.version))) {
      throw new TripError(422, 'INVALID_INPUT', 'Choose an accepted version.')
    }
    const plan = getAccepted(db, view, Number(req.query.version))
    return reply.type('text/calendar; charset=utf-8').send(toCalendar(view, plan))
  })

  if (deps.routes) {
    const routeService = deps.routes
    app.get<{ Params: { id: string }; Querystring: { version?: string; from?: string; to?: string; modes?: string } }>(api + '/trips/:id/routes', async req => {
      const view = memberTrip(db, req.params.id, memberId(req))
      await mustRead(req, req.params.id)
      const { version, from, to } = req.query
      if (!/^[1-9]\d*$/.test(version ?? '') || !Number.isSafeInteger(Number(version))) throw new TripError(422, 'INVALID_INPUT', 'Choose an accepted version.')
      if (!from || !to || from.length > 200 || to.length > 200) throw new TripError(422, 'INVALID_INPUT', 'Send the from and to stop IDs.')
      return routeService.options(view, Number(version), from, to, readModes(req.query.modes))
    })
  }

  // ---- Public pages: no session needed, and nothing about a trip is revealed ----
  const openLink = async (req: FastifyRequest<{ Params: { id: string; proposal?: string }; Querystring: Record<string, string> }>, reply: FastifyReply) => {
    const { id, proposal } = req.params
    if (!validLinkId(id) || (proposal !== undefined && !validLinkId(proposal))) throw new TripError(404, 'NOT_FOUND', 'Route not found.')
    // The same path is the web app's own route (it reads the trip link from the address), so `web=1` hands the page to the web app.
    if (web && req.query.web === '1') return web.index(req, reply)
    const invite = typeof req.query.invite === 'string' && invitePattern.test(req.query.invite) ? req.query.invite : undefined
    return browserPage(reply, 200, openInAppPage(config, { tripId: id, proposalId: proposal, join: req.query.join === '1', invite }, Boolean(web)))
  }
  // The "create the trip in the app" link the bot posts where a channel has no trip. A static route, so "new" never reaches :id.
  app.get<{ Querystring: { guild?: unknown; channel?: unknown; web?: unknown } }>('/trips/new', async (req, reply) => {
    const { guild, channel } = req.query
    if (typeof channel !== 'string' || !validDiscordId(channel) || (guild !== undefined && (typeof guild !== 'string' || !validDiscordId(guild)))) {
      throw new TripError(404, 'NOT_FOUND', 'Route not found.')
    }
    if (web && req.query.web === '1') return web.index(req, reply)
    return browserPage(reply, 200, newTripPage(config, { channelId: channel, ...(guild !== undefined && { guildId: guild }) }, Boolean(web)))
  })
  app.get('/trips/:id', openLink)
  app.get('/trips/:id/proposals/:proposal', openLink)

  app.get('/.well-known/apple-app-site-association', async (_req, reply) =>
    reply.type('application/json').send(appleAppSiteAssociation(config)))
  app.get('/.well-known/assetlinks.json', async (_req, reply) => reply.type('application/json').send(assetLinks(config)))

  // A signed, short-lived download. The signature stands in for a bearer token, so it is bound to one member,
  // who must still belong to the trip.
  app.get<{ Params: { file: string }; Querystring: Record<string, string> }>('/calendar/:file', async (req, reply) => {
    const tripId = /^(.+)\.ics$/.exec(req.params.file)?.[1]
    const { version, member, exp, sig } = req.query
    const denied = new TripError(401, 'UNAUTHENTICATED', 'This calendar link is invalid or has expired.')
    if (!tripId || !/^[1-9]\d{0,8}$/.test(version ?? '') || !member || !/^\d{1,10}$/.test(exp ?? '') || !sig) throw denied
    if (!verifyCalendarLink(secret, { tripId, version: Number(version), memberId: member, exp: Number(exp), sig, now: now() })) throw denied
    const view = memberTrip(db, tripId, member)
    const plan = getAccepted(db, view, Number(version))
    return reply.type('text/calendar; charset=utf-8')
      .header('Content-Disposition', `attachment; filename="waymark-v${plan.version}.ics"`)
      .send(toCalendar(view, plan))
  })

  return { app, queue, trips, config, runHooks, linkHooks }
}

// The server the tests and the local preview have always used: demo tokens, no Discord.
export function buildLocalServer(db: DatabaseSync, sessions: ReadonlyMap<string, DemoSession>) {
  return buildServer(db, { config: localConfig({ devSessions: true }), demoSessions: sessions }).app
}
