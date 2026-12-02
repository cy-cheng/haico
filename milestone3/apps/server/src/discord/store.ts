import type { DatabaseSync } from 'node:sqlite'
import type { Id } from '@waymark/contracts'
import { migrate, type Migration } from '../db/index.js'
import { jobOf, type CardBinding, type CardStore } from './ports.js'
import type { ReviewCardBinding, ReviewDialog, ReviewStore } from './review-adapter.js'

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
}

export function createDiscordStore(db: DatabaseSync, now: () => number = Date.now): DiscordStore {
  migrate(db, [discordMigration, discordPostedMigration])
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
      db.prepare(`INSERT OR REPLACE INTO discord_reviews (channel_id, message_id, trip_id, proposal_id, card) VALUES (?, ?, ?, ?, ?)`)
        .run(card.channelId, card.messageId, card.tripId, card.proposalId, card.card)
    },
    cards() {
      return db.prepare('SELECT channel_id, message_id, trip_id, proposal_id, card FROM discord_reviews ORDER BY rowid').all().map(row => ({
        channelId: String(row.channel_id), messageId: String(row.message_id), tripId: String(row.trip_id),
        proposalId: String(row.proposal_id), card: row.card as Required<ReviewCardBinding>['card'],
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
    openJobs: () => db.prepare('SELECT DISTINCT job_id FROM discord_cards WHERE open = 1 AND job_id IS NOT NULL AND updated_at > ?')
      .all(now() - day).map(row => String(row.job_id)),
  }
}
