import type { DatabaseSync } from 'node:sqlite'
import type { Client } from 'discord.js'
import type { ChannelAccess } from '../auth/discord.js'
import type { ServerConfig } from '../config.js'
import type { RunHook, WaymarkServer } from '../http/server.js'
import type { JobFinished } from '../jobs/queue.js'
import type { SummaryRange, TripView } from '@waymark/contracts'
import { compareMessageIds } from '../memory/scope.js'
import { calendarLinks } from '../trip/calendar-link.js'
import { startDiscordBot, type DiscordBot } from './bot.js'
import { createAnnouncer } from './jobs.js'
import { discordTrips, memberFor, scopeStart } from './server-ports.js'
import { createDiscordStore } from './store.js'

export type DiscordConnection = {
  bot: DiscordBot
  // Settles when the jobs that finished while the bot was away have been announced.
  reconciled: Promise<void>
  // Resolves when every click, message and job announcement received so far has been handled.
  idle(): Promise<void>
  close(): Promise<void>
}

export type ConnectOptions = {
  db: DatabaseSync
  server: Pick<WaymarkServer, 'trips' | 'queue'> & Partial<Pick<WaymarkServer, 'runHooks'>>
  config: ServerConfig
  // The same ChannelAccess the server uses to let people create and join trips.
  channelAccess: ChannelAccess
  // Lets a test supply a fake discord.js client. Otherwise the bot logs in with `config.discord.botToken`.
  client?: Client
  log?: (message: string, error?: unknown) => void
  now?: () => number
  // Passed through to the bot: how often an open #19 re-reads its job as a fallback to the finished-job events.
  pollIntervalMs?: number
}

type Row = Record<string, unknown>
const watchedKinds = ['ingest', 'retry_import', 'summarize']

function eventOf(row: Row): JobFinished {
  return {
    tripId: String(row.trip_id), jobId: String(row.id), memberId: String(row.member_id), kind: String(row.kind),
    payload: JSON.parse(String(row.payload)), status: row.status as JobFinished['status'],
  }
}

// Connects the bot to the running server: real ports, persistence, and the job queue's finished-job events. Call it after
// `buildServer`. It may run before or after `queue.start()`: what finished while the bot was away is announced when it connects.
export async function connectDiscord(options: ConnectOptions): Promise<DiscordConnection> {
  const { db, server, config } = options
  // Card buttons link to the app and to calendar downloads, and Discord only accepts https links on a button.
  if (new URL(config.publicUrl).protocol !== 'https:') {
    throw new Error('The Discord bot needs WAYMARK_PUBLIC_URL to be an https:// origin (a tunnel such as cloudflared works for local tests).')
  }
  const log = options.log ?? ((message, error) => console.error(message, error ?? ''))
  const now = options.now ?? Date.now
  const personaBots = config.discord.personaBots ?? []
  if (personaBots.length) log(`WAYMARK_TEST_PERSONA_BOTS is on: ${personaBots.length} bot account(s) are read as members. Test guilds only.`)
  const store = createDiscordStore(db, now)
  const trips = discordTrips(db, server.trips, options.channelAccess, now)
  const scopeFloor = scopeStart(db)
  // Where to resume reading a collecting trip's channel: after the newest message already collected, but never before the scope allows.
  async function activeChannels() {
    const channels: { channelId: string; since: string | null }[] = []
    for (const row of db.prepare(`SELECT snapshot FROM trips WHERE json_extract(snapshot, '$.collection') = 'active'`).all()) {
      const view = JSON.parse(String(row.snapshot)) as TripView
      let since = await scopeFloor({ memberId: view.trip.creatorId ?? '' }, view)
      for (const stored of db.prepare('SELECT source_id FROM memory_sources WHERE trip_id = ?').all(view.trip.id)) {
        const id = String(stored.source_id)
        if (!since || (compareMessageIds(id, since) ?? -1) > 0) since = id
      }
      channels.push({ channelId: view.trip.channelId, since })
    }
    return channels
  }
  const bot = await startDiscordBot({
    activeChannels,
    trips, appOrigin: config.publicUrl, store: store.cards, reviewStore: store.reviews, memberFor: memberFor(db), scopeStart: scopeStart(db),
    calendarLinks: calendarLinks(db, config),
    personaBots, token: config.discord.botToken, client: options.client, pollIntervalMs: options.pollIntervalMs, log,
  })
  const announcing = new Set<Promise<void>>()
  const announceNow = createAnnouncer({ trips, cards: bot.cards, store, guildOf: channelId => bot.guildOf(channelId), log })
  const announce = (event: JobFinished) => {
    const work = announceNow(event).finally(() => announcing.delete(work))
    announcing.add(work)
    return work
  }
  const unsubscribe = server.queue.onFinished(announce)

  // Commands that read messages from before the bot was looking: a summary range, and a collect that widens the scope. This is
  // the one place both doors (the app's HTTP API and the bot's buttons) meet.
  const hooks = server.runHooks
  const beforeRun: RunHook = async ({ actor, tripId, command }) => {
    if (command.kind === 'summarize') await bot.readEarlier.forSummary(actor, tripId, command.range as SummaryRange)
  }
  const afterRun: RunHook = async ({ actor, tripId, command }) => {
    const scope = command.scope as { mode?: string } | undefined
    if (command.kind === 'collect' && scope?.mode && scope.mode !== 'from_now') await bot.readEarlier.afterCollect(actor, tripId)
  }
  hooks?.before.add(beforeRun)
  hooks?.after.add(afterRun)

  // Jobs that finished while the bot was away, or whose announcement failed. What was already announced is skipped by the
  // claim in SQLite, and card redraws are idempotent.
  const since = now() - 24 * 60 * 60 * 1000
  const marks = watchedKinds.map(() => '?').join(',')
  const finished = db.prepare(`SELECT trip_id, id, member_id, kind, payload, status FROM job_queue
    WHERE status IN ('succeeded', 'failed', 'cancelled') AND updated_at > ? AND (kind IN (${marks}) OR id IN (SELECT value FROM json_each(?)))
    ORDER BY updated_at`).all(since, ...watchedKinds, JSON.stringify(store.openJobs()))
  const reconciled = (async () => {
    for (const row of finished) await announce(eventOf(row))
    // Messages posted in collecting channels while the bot was away.
    await bot.catchUp().catch(error => log('Waymark could not catch up on missed messages.', error))
  })()

  async function idle(): Promise<void> {
    for (;;) {
      await bot.idle()
      if (!announcing.size) return
      await Promise.all([...announcing])
    }
  }

  return {
    bot, reconciled, idle,
    async close() {
      unsubscribe()
      hooks?.before.delete(beforeRun)
      hooks?.after.delete(afterRun)
      await reconciled
      await idle()
      await bot.close()
    },
  }
}
