import { randomBytes } from 'node:crypto'
import { loadConfig } from './config.js'
import { isDemoTrip, openDatabase } from './db/index.js'
import { missingLinkSettings } from './http/links.js'
import { buildServer, type DemoSession } from './http/server.js'
import { JobQueue } from './jobs/queue.js'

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
const { app: server } = buildServer(db, { config, queue, demoSessions: sessions })
server.addHook('onClose', async () => {
  await queue.stop()
  db.close()
})
try {
  const address = await server.listen({ host: config.host, port: config.port })
  queue.start()
  console.log('Waymark listening on %s (public URL %s).', address, config.publicUrl)
  if (config.devSessions) {
    console.log('Demo sessions are on. Enter one of these two-hour tokens in the app:')
    for (const [token, session] of sessions) console.log('%s: %s', session.memberId, token)
    if (!['127.0.0.1', 'localhost', '::1'].includes(config.host)) {
      console.warn('WARNING: demo tokens are enabled on a non-loopback host. Set WAYMARK_DEV_SESSIONS=0 on a public server.')
    }
  }
  if (!config.discord.clientId || !config.discord.clientSecret) console.log('Discord sign-in is off: set DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET.')
  if (!config.discord.botToken && !config.devSessions) console.log('Creating and joining trips needs DISCORD_BOT_TOKEN to verify channel access.')
  const missing = missingLinkSettings(config)
  if (missing.length && !config.devSessions) console.log('The app-link files carry placeholders until these are set: %s.', missing.join(', '))
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => { void server.close() })
} catch (error) {
  await server.close()
  throw error
}
