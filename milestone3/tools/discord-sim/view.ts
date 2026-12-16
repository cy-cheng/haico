// Reopens a finished sim run read-only, so its trip can be looked at in the Waymark web app again.
// Copies the run's database, starts the real HTTP API and web app on it (no Discord, no job queue), signs the members in with the
// fake OAuth, and prints their sessions as JSON on the first line of stdout.
//
//   node --env-file=.env --import tsx tools/discord-sim/view.ts --run <half dir with sim.sqlite and transcript.json> --api-port 4290 --web-dir <export>
import { copyFileSync, existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { openDatabase } from '../../apps/server/src/db/index.js'
import { buildServer } from '../../apps/server/src/http/server.js'
import { discordUsers, fakeDiscord, signIn, testConfig } from '../../apps/server/src/http/test-support.js'
import { JobQueue } from '../../apps/server/src/jobs/queue.js'
import { adaptersFromEnv, createMemoryService } from '../../apps/server/src/memory/index.js'
import { plannerFromEnv, registerPlanner } from '../../apps/server/src/planner/index.js'
import { routesFromEnv } from '../../apps/server/src/routes/env.js'
import { createRouteService } from '../../apps/server/src/routes/service.js'
import { recordProviderAttempts } from '../../apps/server/src/usage/index.js'

const { values: flags } = parseArgs({ options: {
  run: { type: 'string' }, 'api-port': { type: 'string', default: '4290' }, 'web-dir': { type: 'string' },
} })
const run = resolve(flags.run!)
if (!existsSync(join(run, 'sim.sqlite'))) throw new Error(`No sim.sqlite in ${run}`)
// A copy, so the run's own database is never changed (the WAL is copied with it).
const dir = mkdtempSync(join(tmpdir(), 'waymark-view-'))
for (const suffix of ['', '-wal', '-shm']) if (existsSync(join(run, 'sim.sqlite' + suffix))) copyFileSync(join(run, 'sim.sqlite' + suffix), join(dir, 'sim.sqlite' + suffix))
const meta = JSON.parse(readFileSync(join(run, 'transcript.json'), 'utf8')).meta
const members: { id: string; key: string; name: string }[] = meta.members
const channelId: string = meta.channel.id

const db = openDatabase(join(dir, 'sim.sqlite'))
const queue = new JobQueue(db, { onError: () => {} }) // never started: nothing new is planned or imported
const real = adaptersFromEnv(process.env)
const memory = createMemoryService({ db, queue, adapters: real })
const routesFactory = routesFromEnv(process.env)
const routes = routesFactory ? createRouteService({ db, routes: tripId => routesFactory(recordProviderAttempts(db)(tripId)) }) : undefined
const facts = real.places
  ? (tripId: string) => { const places = real.places!(recordProviderAttempts(db)(tripId, null)); return (placeId: string, date: string, zone: string) => places.facts(placeId, date, zone) }
  : undefined
for (const member of members) discordUsers[member.id] = { username: member.key, global_name: member.name }
const channelAccess = { async read(userId: string, id: string) { return id === channelId && members.some(m => m.id === userId) ? { name: meta.channel.name } : null } }
const apiPort = Number(flags['api-port'])
const apiOrigin = `http://127.0.0.1:${apiPort}`
const config = testConfig({
  discord: { clientId: 'client-id', clientSecret: 'client-secret', botToken: 'view-fake-token-never-used' },
  publicUrl: apiOrigin, allowLocalOrigins: true, host: '127.0.0.1', port: apiPort,
  ...(flags['web-dir'] ? { webDir: resolve(flags['web-dir']) } : {}),
})
const discordFetch = fakeDiscord()
const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  if (String(input) === 'https://discord.com/api/v10/oauth2/token' && init?.body) {
    const form = new URLSearchParams(String(init.body))
    form.set('redirect_uri', form.get('redirect_uri')!.replace(apiOrigin, 'https://waymark.example.test'))
    return discordFetch(input, { ...init, body: form.toString() })
  }
  return discordFetch(input, init)
}) as typeof fetch
// Registered so the app shows its AI Chat as connected; the queue never starts, so nothing is planned.
const planner = plannerFromEnv({ db, env: process.env, places: real.places, routes: routesFactory ?? undefined })
if (planner) registerPlanner(queue, planner)
const server = buildServer(db, { config, fetch: fakeFetch, channelAccess, queue, memory, routes, facts, capabilities: { transcription: false, discordBot: true } })
const sessions: Record<string, unknown> = {}
for (const member of members) sessions[member.key] = await signIn(server, 'code-' + member.id)
await server.app.listen({ host: '127.0.0.1', port: apiPort })
console.log(JSON.stringify({ origin: apiOrigin, tripId: meta.trip.id, sessions }))
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void server.app.close().finally(() => process.exit(0)) })
