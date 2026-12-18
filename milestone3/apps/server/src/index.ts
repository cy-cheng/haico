import { randomBytes } from 'node:crypto'
import { loadConfig } from './config.js'
import { discordChannelAccess } from './auth/discord.js'
import { isDemoTrip, openDatabase } from './db/index.js'
import { connectInBackground, type BackgroundConnection } from './discord/background.js'
import { connectDiscord } from './discord/wire.js'
import { missingLinkSettings } from './http/links.js'
import { buildServer, type DemoSession } from './http/server.js'
import { JobQueue } from './jobs/queue.js'
import { adaptersFromEnv, createMemoryService } from './memory/index.js'
import { plannerFromEnv, registerPlanner } from './planner/index.js'
import { routesFromEnv, withWebFallback } from './routes/env.js'
import { createRouteService } from './routes/service.js'
import { recordProviderAttempts } from './usage/index.js'

const config = loadConfig()
const db = openDatabase()
// The seeded demo is only needed for the demo tokens. A deployed server starts from an empty database.
if (config.devSessions && !isDemoTrip(db)) {
  db.close()
  throw new Error('Run npm run seed:demo first and use the same WAYMARK_DB_PATH, or set WAYMARK_DEV_SESSIONS=0.')
}

const sessions = new Map<string, DemoSession>()
if (config.devSessions) {
  for (const memberId of ['alex', 'mia']) {
    sessions.set(randomBytes(32).toString('base64url'), { memberId, expiresAt: Date.now() + 2 * 60 * 60 * 1000 })
  }
}

const queue = new JobQueue(db)
// Register model-backed job handlers here, before queue.start(). See apps/server/src/jobs/README.md.
//   queue.register('plan.draft', planDraftHandler)
// Trip memory: the real adapters exist only for the variables that are set. Without them the import and summary commands
// keep answering 422 UNSUPPORTED_COMMAND and place search is off, so the local preview needs no credentials.
const memoryAdapters = adaptersFromEnv(process.env)
const memory = createMemoryService({ db, queue, adapters: memoryAdapters })
memory.register()
// Planner and routes follow the same rule. plan draft/revise and answer need OPENROUTER_API_KEY and WAYMARK_MODEL_PLANNING.
// GET /trips/{t}/routes and the choose_route change need GOOGLE_ROUTES_API_KEY (or the shared GOOGLE_MAPS_API_KEY). Each also adds opening hours and travel
// estimates to the planner when its key is there. Without them these keep answering 422 UNSUPPORTED_COMMAND or 404.
// Where Google has no transit (Japan), travel times are looked up on the web through the memory model, unless WAYMARK_ROUTES_WEB=off.
const routesFactory = withWebFallback({ db, env: process.env, routes: routesFromEnv(process.env), model: memoryAdapters.model })
const planner = plannerFromEnv({ db, env: process.env, places: memoryAdapters.places, routes: routesFactory ?? undefined })
if (planner) registerPlanner(queue, planner)
const routes = routesFactory
  ? createRouteService({ db, routes: tripId => routesFactory(recordProviderAttempts(db)(tripId)) }) : undefined
// The bot checks channel access the same way creating and joining a trip does.
const channelAccess = config.discord.botToken ? discordChannelAccess(config.discord.botToken) : undefined
// Read on every GET /capabilities: discordBot turns true once the gateway is connected.
const capabilities = { transcription: Boolean(memoryAdapters.transcription), discordBot: false }
// Opening hours for manual changes come from the same Places adapter, recorded against the trip.
const facts = memoryAdapters.places
  ? (tripId: string) => { const places = memoryAdapters.places!(recordProviderAttempts(db)(tripId, null)); return (placeId: string, date: string, zone: string) => places.facts(placeId, date, zone) }
  : undefined
const travelRoutes = routesFactory ? (tripId: string, jobId: string) => routesFactory(recordProviderAttempts(db)(tripId, jobId)) : undefined
const built = buildServer(db, { config, queue, memory, routes, facts, demoSessions: sessions, channelAccess, capabilities, travelRoutes })
const server = built.app
server.addHook('onClose', async () => {
  await queue.stop()
  db.close()
})
let discord: BackgroundConnection | undefined
try {
  const address = await server.listen({ host: config.host, port: config.port })
  queue.start()
  // The Discord bot starts only with a bot token, so the local preview needs none. It connects in the background: a Discord outage
  // or a bad token never takes the API or the job worker down, and discordBot turns true only once the gateway is connected.
  // What finished while the bot was away is announced when it connects.
  if (config.discord.botToken && channelAccess) {
    discord = connectInBackground({
      connect: () => connectDiscord({ db, server: built, config, channelAccess }),
      onConnected: connection => {
        capabilities.discordBot = true
        console.log('Discord bot is on as %s.', connection.bot.client.user?.tag ?? 'the Waymark bot')
      },
    })
  }
  console.log('Waymark listening on %s (public URL %s).', address, config.publicUrl)
  if (config.devSessions) {
    console.log('Demo sessions are on. Enter one of these two-hour tokens in the app:')
    for (const [token, session] of sessions) console.log('%s: %s', session.memberId, token)
    if (!['127.0.0.1', 'localhost', '::1'].includes(config.host)) {
      console.warn('WARNING: demo tokens are enabled on a non-loopback host. Set WAYMARK_DEV_SESSIONS=0 on a public server.')
    }
  }
  console.log('Trip memory: imports %s, summaries %s, place search %s, audio transcription %s.',
    queue.has('ingest') ? 'on' : 'off (set OPENROUTER_API_KEY, WAYMARK_MODEL_EXTRACTION, GOOGLE_PLACES_API_KEY)', queue.has('summarize') ? 'on' : 'off',
    memory.canSearch ? 'on' : 'off (set GOOGLE_PLACES_API_KEY)', memoryAdapters.transcription ? 'on' : 'off')
  console.log('Planner: draft, revise and answer %s. Routes: %s.',
    queue.has('plan.revise') ? 'on' : 'off (set OPENROUTER_API_KEY, WAYMARK_MODEL_PLANNING)',
    routes ? 'on' : 'off (set GOOGLE_ROUTES_API_KEY)')
  if (!config.discord.clientId || !config.discord.clientSecret) console.log('Discord sign-in is off: set DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET.')
  if (!config.discord.botToken) {
    console.log('Discord bot is off: set DISCORD_BOT_TOKEN to post cards and collect messages.%s',
      config.devSessions ? '' : ' Creating and joining trips needs it too, to verify channel access.')
  }
  const missing = missingLinkSettings(config)
  if (missing.length && !config.devSessions) console.log('The app-link files carry placeholders until these are set: %s.', missing.join(', '))
  for (const signal of ['SIGTERM', 'SIGINT']) {
    process.once(signal, () => {
      void (async () => {
        await discord?.stop().catch(error => console.error('The Discord bot did not close cleanly.', error))
        await server.close()
      })()
    })
  }
} catch (error) {
  await discord?.stop().catch(() => undefined)
  await server.close()
  throw error
}
