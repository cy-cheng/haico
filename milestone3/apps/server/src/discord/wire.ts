import type { DatabaseSync } from 'node:sqlite'
import type { Client } from 'discord.js'
import type { ChannelAccess } from '../auth/discord.js'
import type { ServerConfig } from '../config.js'
import type { LinkHook, RunHook, WaymarkServer } from '../http/server.js'
import type { JobFinished } from '../jobs/queue.js'
import type { SummaryRange, TripView } from '@waymark/contracts'
import { compareMessageIds } from '../memory/scope.js'
import { calendarLinks } from '../trip/calendar-link.js'
import { startDiscordBot, type DiscordBot } from './bot.js'
import { buildWelcomeCard } from './cards.js'
import { createAnnouncer } from './jobs.js'
import { discordDoor } from './ports.js'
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
  server: Pick<WaymarkServer, 'trips' | 'queue'> & Partial<Pick<WaymarkServer, 'runHooks' | 'linkHooks'>>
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
const watchedKinds = ['ingest', 'retry_import', 'summarize', 'suggest', 'plan.draft', 'plan.revise', 'answer']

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
  // What the channel's #20 and #21 cards must say after something changed the trip (a command from either door, a finished job): the ones
  // that went out of date or were replaced close, without buttons. A failure is logged and never reaches the command or the job.
  async function settleNow(actor: { memberId: string }, tripId: string): Promise<void> {
    await bot.review.settle(actor, tripId).catch(error => {
      // Someone who just left, or a trip that was deleted, has nothing to redraw.
      const code = (error as { code?: string } | null)?.code
      if (code !== 'FORBIDDEN' && code !== 'NOT_FOUND') log(`Waymark could not close the out-of-date cards of trip ${tripId}.`, error)
    })
  }
  const announce = (event: JobFinished) => {
    const work = announceNow(event).then(() => settleNow({ memberId: event.memberId }, event.tripId)).finally(() => announcing.delete(work))
    announcing.add(work)
    return work
  }
  const unsubscribe = server.queue.onFinished(announce)

  // The one-time welcome: the bot reads nothing until it is mentioned, so it introduces itself once when a trip is linked to a channel.
  // The claim in SQLite makes it once per trip and channel, across restarts and reconnects; a failed post gives the claim back, so the
  // next start tries again, and nothing here can fail the trip creation that triggered it.
  const tripOf = db.prepare(`SELECT json_extract(snapshot, '$.trip.name') AS name, json_extract(snapshot, '$.trip.channelId') AS channel_id,
    json_extract(snapshot, '$.trip.archived') AS archived,
    json_extract(snapshot, '$.trip.creatorId') AS creator_id FROM trips WHERE id = ?`)
  async function welcomeNow(tripId: string): Promise<void> {
    const row = tripOf.get(tripId)
    if (!row || row.archived) return
    const channelId = String(row.channel_id)
    if (!store.claimWelcome(tripId, channelId)) return
    try {
      await bot.post(channelId, buildWelcomeCard(String(row.name ?? 'this trip'), bot.userId()))
      store.markWelcomed(tripId, channelId)
    } catch (error) {
      store.releaseWelcome(tripId, channelId)
      log(`Waymark could not post its welcome in channel ${channelId}.`, error)
    }
  }
  const welcome = (tripId: string) => {
    const work = welcomeNow(tripId).catch(error => log('Waymark could not post its welcome.', error)).finally(() => announcing.delete(work))
    announcing.add(work)
    return work
  }
  const onLinked: LinkHook = ({ tripId }) => welcome(tripId)
  server.linkHooks?.add(onLinked)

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

  // What the channel learns about a version made in the app, by Apply or by a member's own change (edit mode, a route choice, a restore).
  // The after hooks fire for both doors; a command that ran through the bot's own port (a button) is marked by `discordDoor`, and its card
  // is already redrawn by the button's handler. The proposal's #20 is redrawn as applied; with none, the version card is posted once (claim,
  // post, mark, as for jobs and the welcome), so a retry, a restart or a second hook never posts a version twice. A failure is logged and
  // never reaches the app's command.
  async function announceVersion(actor: { memberId: string }, tripId: string, proposalId: string, appliedBy: string): Promise<void> {
    await bot.review.versionApplied(actor, tripId, proposalId, appliedBy, version => ({
      take: () => store.claimVersion(tripId, version, proposalId, appliedBy),
      done: () => store.markVersionPosted(tripId, version),
      release: () => store.releaseVersion(tripId, version),
    }))
    // The #19 draft card closes, as it does when Apply is pressed on the #20.
    await bot.cards.refreshProposal(actor, tripId, proposalId)
  }
  // A manual change is applied by its own job, so the proposal is read from the job the command returned.
  async function manualVersion(actor: { memberId: string }, tripId: string, result: unknown): Promise<void> {
    const jobId = (result as { jobId?: unknown } | null)?.jobId
    if (typeof jobId !== 'string') return
    const job = await trips.job(actor, tripId, jobId)
    if (job.status !== 'succeeded' || job.result.kind !== 'proposal' || !job.result.applied) return
    await announceVersion(actor, tripId, job.result.proposalId, actor.memberId)
  }
  const versionHook: RunHook = ({ actor, tripId, command, result }) => {
    if (discordDoor.getStore()) return Promise.resolve()
    let work: Promise<void> | null = null
    if (command.kind === 'decide' && command.action === 'apply') {
      work = announceVersion(actor, tripId, String(command.proposalId), actor.memberId)
    } else if (command.kind === 'plan' && (command.request as { kind?: unknown } | undefined)?.kind === 'manual') {
      work = manualVersion(actor, tripId, result)
    }
    if (!work) return Promise.resolve()
    const tracked = work.catch(error => log(`Waymark could not show the ${command.kind} in the channel.`, error)).finally(() => announcing.delete(tracked))
    announcing.add(tracked)
    return tracked
  }
  hooks?.after.add(versionHook)
  // A place edited in the app (a vote, a note, removed or restored, another branch) redraws its cards in the channel, so the vote
  // counts on the buttons match the app. A press of the card's own button is redrawn by its handler (`discordDoor`).
  const placeHook: RunHook = ({ actor, tripId, command }) => {
    const edit = command.kind === 'edit_memory' ? command.edit as { candidateId?: unknown } | undefined : undefined
    if (discordDoor.getStore() || typeof edit?.candidateId !== 'string') return Promise.resolve()
    const work: Promise<void> = bot.cards.refreshCandidate(actor, tripId, edit.candidateId)
      .catch(error => log('Waymark could not redraw the place card.', error)).finally(() => announcing.delete(work))
    announcing.add(work)
    return work
  }
  hooks?.after.add(placeHook)
  // Whatever the command was (an app edit that removed a place, a newer version, a kept proposal), the cards it made out of date close.
  // A card that is already in its last state is skipped, so this is cheap.
  const settleHook: RunHook = ({ actor, tripId }) => {
    const work = settleNow(actor, tripId).finally(() => announcing.delete(work))
    announcing.add(work)
    return work
  }
  hooks?.after.add(settleHook)

  // Jobs that finished while the bot was away, or whose announcement failed. What was already announced is skipped by the
  // claim in SQLite, and card redraws are idempotent.
  const since = now() - 24 * 60 * 60 * 1000
  const marks = watchedKinds.map(() => '?').join(',')
  const finished = db.prepare(`SELECT trip_id, id, member_id, kind, payload, status FROM job_queue
    WHERE status IN ('succeeded', 'failed', 'cancelled') AND updated_at > ? AND (kind IN (${marks}) OR id IN (SELECT value FROM json_each(?)))
    ORDER BY updated_at`).all(since, ...watchedKinds, JSON.stringify(store.openJobs()))
  const reconciled = (async () => {
    for (const row of finished) await announce(eventOf(row))
    // Trips linked while the bot was away (or whose welcome failed) get theirs now; a posted welcome is never repeated.
    for (const tripId of store.unwelcomed(db.prepare('SELECT id FROM trips').all().map(row => String(row.id)))) await welcome(tripId)
    // Version cards claimed for an app-applied version but never posted (a failed post, or the process died in between).
    for (const row of store.unpostedVersions()) {
      try {
        await announceVersion({ memberId: row.appliedBy }, row.tripId, row.proposalId, row.appliedBy)
        store.markVersionPosted(row.tripId, row.version)
      } catch (error) {
        log(`Waymark could not post the card for version ${row.version}.`, error)
      }
    }
    // Cards that went out of date while the bot was away. The trip's creator reads the trip for it; a trip they cannot read is logged.
    for (const tripId of bot.review.openTrips()) {
      const creator = tripOf.get(tripId)?.creator_id
      if (creator) await settleNow({ memberId: String(creator) }, tripId)
    }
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
      server.linkHooks?.delete(onLinked)
      hooks?.before.delete(beforeRun)
      hooks?.after.delete(afterRun)
      hooks?.after.delete(versionHook)
      hooks?.after.delete(settleHook)
      await reconciled
      await idle()
      await bot.close()
    },
  }
}
