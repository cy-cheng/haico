import type { DatabaseSync } from 'node:sqlite'
import type { Id } from '@waymark/contracts'
import { migrate, type Migration } from '../db/index.js'
import { jobOf, type CardBinding, type CardStore } from './ports.js'
import type { ReviewCard, ReviewDialog, ReviewStore } from './review-adapter.js'

// What the bot must remember across a restart. The tables carry no foreign keys: a card outlives nothing it needs to, and a
// binding for a trip that is gone just fails its next click with a private message.
export const discordMigration: Migration = {
  id: 'discord-v1',
  sql: `
    -- One row per card the bot posted (#18, #11, #22, #12, the poll message, #19). The binding JSON is ports.ts's CardBinding.
    -- job_id and candidate_id are copies of binding fields, kept so the bot can find cards by job or by candidate.
    -- open is 1 while the card still waits on a job, so a restart knows which cards to redraw.
    CREATE TABLE discord_cards (
      channel_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      trip_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      job_id TEXT,
      candidate_id TEXT,
      open INTEGER NOT NULL DEFAULT 0,
      binding TEXT NOT NULL CHECK (json_valid(binding)),
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (channel_id, message_id)
    ) STRICT;
    CREATE INDEX discord_cards_job ON discord_cards (job_id) WHERE job_id IS NOT NULL;
    CREATE INDEX discord_cards_candidate ON discord_cards (trip_id, candidate_id) WHERE candidate_id IS NOT NULL;
    -- The #20 and #21 cards, registered with the review adapter. card is 'proposal' or 'version'.
    CREATE TABLE discord_reviews (
      channel_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      trip_id TEXT NOT NULL,
      proposal_id TEXT NOT NULL,
      card TEXT NOT NULL CHECK (card IN ('proposal', 'version')),
      PRIMARY KEY (channel_id, message_id)
    ) STRICT;
    -- Private Save & finish dialogs. They stop working after a while, see ReviewAdapterOptions.dialogTtlMs.
    CREATE TABLE discord_dialogs (
      channel_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      trip_id TEXT NOT NULL,
      version_card TEXT NOT NULL,
      plan_version INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (channel_id, message_id)
    ) STRICT;
    -- Jobs whose result the bot has already announced in the channel. This is what makes announcing safe to repeat after a restart.
    CREATE TABLE discord_job_posts (
      job_id TEXT PRIMARY KEY NOT NULL,
      posted_at INTEGER NOT NULL
    ) STRICT;
  `,
}

// Rows that existed before this column count as posted: they were only ever written once the post had been tried.
export const discordPostedMigration: Migration = {
  id: 'discord-v2-job-posted',
  sql: `ALTER TABLE discord_job_posts ADD COLUMN posted INTEGER NOT NULL DEFAULT 1;`,
}

// The one-time welcome the bot posts when a trip is linked to a channel. A row is the claim to post it; `posted` is 1 once it went out.
// Trips that already existed when the welcome was added count as welcomed (`discord-v6-welcome-existing`), so a deploy does not post a
// welcome into channels that have used Waymark for weeks.
export const discordWelcomeMigration: Migration = {
  id: 'discord-v3-welcome',
  sql: `
    CREATE TABLE discord_welcomes (
      trip_id TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      posted INTEGER NOT NULL DEFAULT 0,
      claimed_at INTEGER NOT NULL,
      PRIMARY KEY (trip_id, channel_id)
    ) STRICT;
  `,
}

// Versions applied in the app. A row is the claim to post the version card for a version that had no card in the channel (`posted` is 1
// once it went out), and keeps who applied it and which proposal it came from so a failed post can be tried again. `applied_by` on a
// review card is that member, so a redraw keeps the "Mia applied version 2" line.
export const discordVersionMigration: Migration = {
  id: 'discord-v4-version-posts',
  sql: `
    ALTER TABLE discord_reviews ADD COLUMN applied_by TEXT;
    CREATE TABLE discord_version_posts (
      trip_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      proposal_id TEXT NOT NULL,
      applied_by TEXT NOT NULL,
      posted INTEGER NOT NULL DEFAULT 0,
      claimed_at INTEGER NOT NULL,
      PRIMARY KEY (trip_id, version)
    ) STRICT;
  `,
}

// A #20 or #21 card that reached its last state (kept, out of date, replaced, or an old version) is drawn once more without buttons and then
// left alone. `closed` is 1 from then on, so a restart does not draw it again.
export const discordClosedMigration: Migration = {
  id: 'discord-v5-review-closed',
  sql: `ALTER TABLE discord_reviews ADD COLUMN closed INTEGER NOT NULL DEFAULT 0;`,
}

// Every trip that exists when this runs is marked as welcomed. It runs once, right after `discord-v3-welcome` on a database that had no
// welcome table yet; on a database that already had it, the trips there were welcomed or claimed already, and `OR IGNORE` keeps those rows.
export const discordWelcomeExistingMigration: Migration = {
  id: 'discord-v6-welcome-existing',
  sql: `INSERT OR IGNORE INTO discord_welcomes (trip_id, channel_id, posted, claimed_at) SELECT id, channel_id, 1, 0 FROM trips;`,
}

const day = 24 * 60 * 60 * 1000
// A claim that was never marked posted is taken to belong to a process that died between claiming and posting.
export const claimTimeoutMs = 5 * 60 * 1000

// A card still waits on its job while it has no result to show: a #19 without a proposal card, or a chooser that is summarizing.
function waiting(binding: CardBinding): boolean {
  if (binding.kind === 'generate') return !(binding.proposalId && binding.reviewMessageId)
  return binding.kind === 'scope' && Boolean(binding.summarizing)
}

export type DiscordStore = {
  cards: CardStore
  reviews: ReviewStore
  // Records that a job's result is about to be announced. False when it already was (or is being), so only one caller posts.
  // A claim that was never marked posted and is older than `claimTimeoutMs` belongs to a crashed process and can be taken over.
  claimJob(jobId: Id): boolean
  // Records that the announcement went out (or that something else will post it), so the claim can never be taken over.
  markPosted(jobId: Id): void
  // Takes the claim back after a failed post, so the next start tries again.
  releaseJob(jobId: Id): void
  // Jobs that cards from the last day are still waiting on.
  openJobs(): Id[]
  // The welcome for a trip's channel: true for the one caller that may post it (it was never claimed, or a claim that never got marked
  // posted is older than `claimTimeoutMs`). markWelcomed records that it went out; releaseWelcome takes the claim back after a failed post.
  claimWelcome(tripId: Id, channelId: Id): boolean
  markWelcomed(tripId: Id, channelId: Id): void
  releaseWelcome(tripId: Id, channelId: Id): void
  // Trips that have no posted welcome yet, among the given ones.
  unwelcomed(tripIds: Id[]): Id[]
  // The version card of an app-applied version: true for the one caller that may post it (never claimed, or a claim that was given back
  // or never marked posted and is older than `claimTimeoutMs`). markVersionPosted records that it went out; releaseVersion gives the
  // claim back after a failed post but keeps the row, so the next start (or the next try) can post it.
  claimVersion(tripId: Id, version: number, proposalId: Id, appliedBy: Id): boolean
  markVersionPosted(tripId: Id, version: number): void
  releaseVersion(tripId: Id, version: number): void
  // Version cards that were claimed but never posted, and whose claim can be taken over.
  unpostedVersions(): { tripId: Id; version: number; proposalId: Id; appliedBy: Id }[]
}

export function createDiscordStore(db: DatabaseSync, now: () => number = Date.now): DiscordStore {
  migrate(db, [discordMigration, discordPostedMigration, discordWelcomeMigration, discordVersionMigration, discordClosedMigration, discordWelcomeExistingMigration])
  db.prepare('DELETE FROM discord_dialogs WHERE created_at < ?').run(now() - day)

  const parse = (row: Record<string, unknown> | undefined): CardBinding | null => row ? JSON.parse(String(row.binding)) as CardBinding : null
  const getCard = db.prepare('SELECT binding FROM discord_cards WHERE channel_id = ? AND message_id = ?')
  const putCard = db.prepare(`INSERT INTO discord_cards (channel_id, message_id, trip_id, kind, job_id, candidate_id, open, binding, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (channel_id, message_id) DO UPDATE SET trip_id = excluded.trip_id, kind = excluded.kind,
    job_id = excluded.job_id, candidate_id = excluded.candidate_id, open = excluded.open, binding = excluded.binding, updated_at = excluded.updated_at`)

  const cards: CardStore = {
    async get(address) {
      return parse(getCard.get(address.channelId, address.messageId))
    },
    async save(binding) {
      putCard.run(binding.channelId, binding.messageId, binding.tripId, binding.kind, jobOf(binding),
        binding.kind === 'place' || binding.kind === 'clarify' ? binding.candidateId : null, waiting(binding) ? 1 : 0, JSON.stringify(binding), now())
    },
    async byJob(jobId) {
      return db.prepare('SELECT binding FROM discord_cards WHERE job_id = ?').all(jobId).map(row => parse(row)!)
    },
    async byCandidate(tripId, candidateId) {
      return db.prepare('SELECT binding FROM discord_cards WHERE trip_id = ? AND candidate_id = ?').all(tripId, candidateId).map(row => parse(row)!)
    },
    async bySummary(tripId, summaryId) {
      return db.prepare(`SELECT binding FROM discord_cards WHERE trip_id = ? AND kind = 'summary' AND json_extract(binding, '$.summaryId') = ? ORDER BY rowid`)
        .all(tripId, summaryId).map(row => parse(row)!)
    },
    async byProposal(tripId, proposalId) {
      return db.prepare(`SELECT binding FROM discord_cards WHERE trip_id = ? AND kind = 'generate' AND json_extract(binding, '$.proposalId') = ?`)
        .all(tripId, proposalId).map(row => parse(row)!)
    },
  }

  const reviews: ReviewStore = {
    saveCard(card) {
      db.prepare(`INSERT INTO discord_reviews (channel_id, message_id, trip_id, proposal_id, card, applied_by, closed) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (channel_id, message_id) DO UPDATE SET trip_id = excluded.trip_id, proposal_id = excluded.proposal_id, card = excluded.card,
        applied_by = excluded.applied_by, closed = excluded.closed`)
        .run(card.channelId, card.messageId, card.tripId, card.proposalId, card.card, card.appliedBy ?? null, card.closed ? 1 : 0)
    },
    cards() {
      return db.prepare('SELECT channel_id, message_id, trip_id, proposal_id, card, applied_by, closed FROM discord_reviews ORDER BY rowid').all().map(row => ({
        channelId: String(row.channel_id), messageId: String(row.message_id), tripId: String(row.trip_id),
        proposalId: String(row.proposal_id), card: row.card as ReviewCard['card'],
        ...(row.applied_by ? { appliedBy: String(row.applied_by) } : {}),
        ...(row.closed ? { closed: true } : {}),
      }))
    },
    saveDialog(dialog: ReviewDialog, createdAt) {
      db.prepare(`INSERT OR REPLACE INTO discord_dialogs (channel_id, message_id, trip_id, version_card, plan_version, created_at)
        VALUES (?, ?, ?, ?, ?, ?)`).run(dialog.channelId, dialog.messageId, dialog.tripId, dialog.versionCard, dialog.planVersion, createdAt)
    },
    dialog(address) {
      const row = db.prepare('SELECT * FROM discord_dialogs WHERE channel_id = ? AND message_id = ?').get(address.channelId, address.messageId)
      return row ? {
        channelId: String(row.channel_id), messageId: String(row.message_id), tripId: String(row.trip_id),
        versionCard: String(row.version_card), planVersion: Number(row.plan_version), createdAt: Number(row.created_at),
      } : null
    },
  }

  return {
    cards, reviews,
    claimJob: jobId => db.prepare('INSERT OR IGNORE INTO discord_job_posts (job_id, posted_at, posted) VALUES (?, ?, 0)').run(jobId, now()).changes > 0
      || db.prepare('UPDATE discord_job_posts SET posted_at = ? WHERE job_id = ? AND posted = 0 AND posted_at < ?')
        .run(now(), jobId, now() - claimTimeoutMs).changes > 0,
    markPosted: jobId => {
      db.prepare(`INSERT INTO discord_job_posts (job_id, posted_at, posted) VALUES (?, ?, 1)
        ON CONFLICT (job_id) DO UPDATE SET posted = 1`).run(jobId, now())
    },
    releaseJob: jobId => { db.prepare('DELETE FROM discord_job_posts WHERE job_id = ?').run(jobId) },
    claimWelcome: (tripId, channelId) => db.prepare('INSERT OR IGNORE INTO discord_welcomes (trip_id, channel_id, posted, claimed_at) VALUES (?, ?, 0, ?)')
      .run(tripId, channelId, now()).changes > 0
      || db.prepare('UPDATE discord_welcomes SET claimed_at = ? WHERE trip_id = ? AND channel_id = ? AND posted = 0 AND claimed_at < ?')
        .run(now(), tripId, channelId, now() - claimTimeoutMs).changes > 0,
    markWelcomed: (tripId, channelId) => {
      db.prepare(`INSERT INTO discord_welcomes (trip_id, channel_id, posted, claimed_at) VALUES (?, ?, 1, ?)
        ON CONFLICT (trip_id, channel_id) DO UPDATE SET posted = 1`).run(tripId, channelId, now())
    },
    releaseWelcome: (tripId, channelId) => {
      db.prepare('DELETE FROM discord_welcomes WHERE trip_id = ? AND channel_id = ? AND posted = 0').run(tripId, channelId)
    },
    claimVersion: (tripId, version, proposalId, appliedBy) => db.prepare(`INSERT OR IGNORE INTO discord_version_posts
      (trip_id, version, proposal_id, applied_by, posted, claimed_at) VALUES (?, ?, ?, ?, 0, ?)`).run(tripId, version, proposalId, appliedBy, now()).changes > 0
      || db.prepare('UPDATE discord_version_posts SET claimed_at = ? WHERE trip_id = ? AND version = ? AND posted = 0 AND claimed_at < ?')
        .run(now(), tripId, version, now() - claimTimeoutMs).changes > 0,
    markVersionPosted: (tripId, version) => {
      db.prepare('UPDATE discord_version_posts SET posted = 1 WHERE trip_id = ? AND version = ?').run(tripId, version)
    },
    releaseVersion: (tripId, version) => {
      // Far in the past, so the claim can be taken again at once whatever the clock says.
      db.prepare('UPDATE discord_version_posts SET claimed_at = ? WHERE trip_id = ? AND version = ? AND posted = 0').run(Number.MIN_SAFE_INTEGER, tripId, version)
    },
    unpostedVersions: () => db.prepare('SELECT trip_id, version, proposal_id, applied_by FROM discord_version_posts WHERE posted = 0 AND claimed_at < ?')
      .all(now() - claimTimeoutMs).map(row => ({
        tripId: String(row.trip_id), version: Number(row.version), proposalId: String(row.proposal_id), appliedBy: String(row.applied_by),
      })),
    unwelcomed: tripIds => tripIds.filter(tripId => !db.prepare('SELECT 1 FROM discord_welcomes WHERE trip_id = ? AND posted = 1').get(tripId)),
    openJobs: () => db.prepare('SELECT DISTINCT job_id FROM discord_cards WHERE open = 1 AND job_id IS NOT NULL AND updated_at > ?')
      .all(now() - day).map(row => String(row.job_id)),
  }
}
