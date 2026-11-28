import type { DatabaseSync } from 'node:sqlite'
import type { Client } from 'discord.js'
import type { ChannelAccess } from '../auth/discord.js'
import type { ServerConfig } from '../config.js'
import type { WaymarkServer } from '../http/server.js'
import type { JobFinished } from '../jobs/queue.js'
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
  server: Pick<WaymarkServer, 'trips' | 'queue'>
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
// `buildServer` and before `queue.start()`, so jobs recovered at start are announced too.
export async function connectDiscord(options: ConnectOptions): Promise<DiscordConnection> {
  const { db, server, config } = options
  // Card buttons link to the app and to calendar downloads, and Discord only accepts https links on a button.
  if (new URL(config.publicUrl).protocol !== 'https:') {
    throw new Error('The Discord bot needs WAYMARK_PUBLIC_URL to be an https:// origin (a tunnel such as cloudflared works for local tests).')
  }
  const log = options.log ?? ((message, error) => console.error(message, error ?? ''))
  const now = options.now ?? Date.now
  const store = createDiscordStore(db, now)
  const trips = discordTrips(db, server.trips, options.channelAccess, now)
  const bot = await startDiscordBot({
    trips, appOrigin: config.publicUrl, store: store.cards, reviewStore: store.reviews, memberFor: memberFor(db), scopeStart: scopeStart(db),
    calendarLinks: calendarLinks(db, config),
    token: config.discord.botToken, client: options.client, pollIntervalMs: options.pollIntervalMs, log,
  })
  const announcing = new Set<Promise<void>>()
  const announceNow = createAnnouncer({ trips, cards: bot.cards, store, guildOf: channelId => bot.guildOf(channelId), log })
  const announce = (event: JobFinished) => {
    const work = announceNow(event).finally(() => announcing.delete(work))
    announcing.add(work)
    return work
  }
  const unsubscribe = server.queue.onFinished(announce)

  // Jobs that finished while the bot was away, or whose announcement failed. What was already announced is skipped by the
  // claim in SQLite, and card redraws are idempotent.
  const since = now() - 24 * 60 * 60 * 1000
  const marks = watchedKinds.map(() => '?').join(',')
  const finished = db.prepare(`SELECT trip_id, id, member_id, kind, payload, status FROM job_queue
    WHERE status IN ('succeeded', 'failed', 'cancelled') AND updated_at > ? AND (kind IN (${marks}) OR id IN (SELECT value FROM json_each(?)))
    ORDER BY updated_at`).all(since, ...watchedKinds, JSON.stringify(store.openJobs()))
  const reconciled = (async () => {
    for (const row of finished) await announce(eventOf(row))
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
      await reconciled
      await idle()
      await bot.close()
    },
  }
}
