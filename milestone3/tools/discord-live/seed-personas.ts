// Gives Discord persona bots a seat in a Waymark trip and a session each, so an agent can act for them through the HTTP API.
// Run it on the machine that holds the Waymark SQLite database (the persona bots only post messages; they cannot press buttons).
//
//   node --import tsx tools/discord-live/seed-personas.ts --db data/waymark.sqlite --list-trips
//   node --import tsx tools/discord-live/seed-personas.ts --db data/waymark.sqlite --trip <tripId> \
//     --persona 111111111111111111:Alex --persona 222222222222222222:Ben
//
// Membership goes through the real join path (`joinTrip` with the trip's current invite token), so archived trips and the other rules still
// apply. The channel-read check is skipped by default (the server makes it for every command anyway); --verify-channel runs it against
// Discord with DISCORD_BOT_TOKEN, which does contact Discord.
// The output file holds live session tokens: it is written with mode 600 and is gitignored. Treat it like a password.
import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import type { DatabaseSync } from 'node:sqlite'
import type { TripInfo } from '@waymark/contracts'
import { allowAnyChannel, discordChannelAccess } from '../../apps/server/src/auth/discord.js'
import { createSession, upsertUser } from '../../apps/server/src/auth/store.js'
import { openDatabase, readTrip } from '../../apps/server/src/db/index.js'
import { setupServer } from '../../apps/server/src/http/setup.js'
import { ensureInvite } from '../../apps/server/src/trip/invite.js'
import { joinTrip } from '../../apps/server/src/trip/lifecycle.js'

const here = dirname(fileURLToPath(import.meta.url))
const usage = `Usage: seed-personas.ts --db <sqlite file> (--list-trips | --trip <tripId> --persona <discordUserId>:<Name> [--persona ...])
         [--out tools/discord-live/out/personas.json] [--verify-channel]`

const { values } = parseArgs({
  options: {
    db: { type: 'string' }, trip: { type: 'string' }, persona: { type: 'string', multiple: true }, out: { type: 'string', default: resolve(here, 'out/personas.json') },
    'list-trips': { type: 'boolean', default: false }, 'verify-channel': { type: 'boolean', default: false },
  },
})

function fail(message: string): never {
  console.error(message)
  process.exit(2)
}

if (!values.db) fail('--db is required.\n' + usage)
const dbPath = resolve(values.db)
if (dbPath === ':memory:' || !existsSync(dbPath) || !statSync(dbPath).isFile()) {
  fail(`No database at ${dbPath}. Run this on the machine that holds the Waymark SQLite file (a missing path is refused so an empty one is never created).`)
}

const db: DatabaseSync = openDatabase(dbPath)
// The same idempotent table setup the server runs at start, so a database that has never been served still works.
setupServer(db)
try {
  if (values['list-trips']) listTrips(db)
  else await seed(db)
} finally {
  db.close()
}

function listTrips(db: DatabaseSync): void {
  const rows = db.prepare('SELECT id FROM trips ORDER BY rowid').all()
  if (!rows.length) console.log('No trips in this database.')
  for (const row of rows) {
    const view = readTrip(db, String(row.id))!
    const trip: TripInfo = view.trip
    console.log(`${trip.id}\tchannel ${trip.channelId}\t${trip.name}\t${trip.firstDate}..${trip.lastDate}\t${view.members.length} members${trip.archived ? '\tARCHIVED' : ''}`)
  }
}

async function seed(db: DatabaseSync): Promise<void> {
  if (!values.trip) fail('--trip is required (see --list-trips).\n' + usage)
  const tripId = values.trip
  const personas = (values.persona ?? []).map(spec => {
    const match = /^(\d{1,25}):([A-Za-z][A-Za-z0-9_]{0,30})$/.exec(spec)
    if (!match) fail(`Bad --persona "${spec}". Use <discordUserId>:<Name>, with a numeric ID and a name of letters, digits and underscores.`)
    return { memberId: match[1]!, name: match[2]! }
  })
  if (!personas.length) fail('Give at least one --persona <discordUserId>:<Name>.\n' + usage)
  if (new Set(personas.map(p => p.name.toLowerCase())).size !== personas.length) fail('Persona names must be different (case does not count).')
  if (new Set(personas.map(p => p.memberId)).size !== personas.length) fail('Persona IDs must be different.')
  const view = readTrip(db, tripId)
  if (!view) fail(`No trip "${tripId}" here. Use --list-trips.`)

  let access = allowAnyChannel
  if (values['verify-channel']) {
    const token = process.env.DISCORD_BOT_TOKEN?.trim()
    if (!token) fail('--verify-channel needs DISCORD_BOT_TOKEN in the environment (it calls the Discord API).')
    access = discordChannelAccess(token)
  }

  const invite = ensureInvite(db, tripId)
  const sessions: { name: string; memberId: string; accessToken: string; expiresAt: number }[] = []
  for (const persona of personas) {
    const now = Date.now()
    upsertUser(db, { id: persona.memberId, name: persona.name }, now)
    await joinTrip(db, access, { id: persona.memberId, name: persona.name }, tripId, 'seed-' + randomUUID(), invite)
    const session = createSession(db, persona.memberId, now)
    sessions.push({ name: persona.name, memberId: persona.memberId, ...session })
    console.log(`joined ${persona.name} (${persona.memberId}) to ${tripId}`)
  }

  const out = resolve(values.out!)
  mkdirSync(dirname(out), { recursive: true })
  const file = { tripId, channelId: readTrip(db, tripId)!.trip.channelId, createdAt: new Date().toISOString(), personas: sessions }
  writeFileSync(out, JSON.stringify(file, null, 2) + '\n', { mode: 0o600 })
  chmodSync(out, 0o600)
  const members = readTrip(db, tripId)!.members.map(member => `${member.name} (${member.id})`).join(', ')
  console.log(`wrote ${sessions.length} session(s) to ${out} (mode 600, expires ${new Date(Math.min(...sessions.map(s => s.expiresAt))).toISOString()} unless used; sessions slide 7 days, 30 days at most)`)
  console.log(`trip members now: ${members}`)
  console.log(`trip channel: ${file.channelId}`)
}
