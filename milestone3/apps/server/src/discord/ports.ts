import { AsyncLocalStorage } from 'node:async_hooks'
import type { Actor, AsyncCommand, Id, JobRef, Source, SyncCommand, TripPort, TripView, VersionSummary } from '@waymark/contracts'
import type { AuthenticatedReviewInteraction, ReviewCardBinding, ReviewMessageAddress, ReviewMessageTransport } from './review-adapter.js'
import type { CardModal, ClarifyPending, EarlierInfo, SummaryChoice, SummaryDecision } from './cards.js'
import type { ReviewMessage } from './review-cards.js'
import type { RequestPort } from '../memory/index.js'

// Everything the #18, #11, #22, #12 and #19 cards need from the rest of the server. A later package connects these.

// Set while a command runs on the bot's behalf (a button press or a mention), so a run hook can tell Discord's door from the app's:
// `server.runHooks.after` fires for both, and it starts inside the caller's async context. `discordTrips` (server-ports.ts) sets it.
export const discordDoor = new AsyncLocalStorage<true>()

// The slice of TripPort the cards call. `run` carries `collect`, `summarize`, `plan`, `answer` and `edit_memory` (vote, resolve, exclude,
// vote_option) with the interaction ID as the Idempotency-Key, `job` feeds #19's progress and `searchPlaces` backs Add place.
// TripPort must resolve the Discord clicker to a member and reject someone who cannot read the bound channel with 403 FORBIDDEN.
// The bot never leaves or deletes a trip for anyone (those commands answer with a TripExit), so its `run` has the two older shapes only.
export type BotRun = {
  (actor: Actor, tripId: Id, command: SyncCommand, key: Id): Promise<TripView>
  (actor: Actor, tripId: Id, command: AsyncCommand, key: Id, discordSource?: Source): Promise<JobRef>
}
export type CardTrips = Pick<TripPort, 'forChannel' | 'view' | 'proposal' | 'job' | 'searchPlaces'> & { run: BotRun }
  // Reading an @mention that asks for something (memory/assist.ts), and saving the places it asks for. Absent without a model or Places.
  & Partial<RequestPort>
  // Every accepted version, newest first (GET /trips/{t}/versions), for the restore card. Absent: the bot cannot list versions.
  & { versions?(actor: Actor, tripId: Id): Promise<VersionSummary[]> }

// The slice of the #20/#21 adapter the generate card needs, so a finished draft shows up as a #20 card the review adapter owns.
export interface ReviewCards {
  register(binding: ReviewCardBinding): void
  refresh(actor: Actor, address: ReviewMessageAddress): Promise<ReviewMessage>
  // Redraws every #20 and #21 card of a proposal (it was replaced, so they should say so). Optional.
  refreshProposal?(actor: Actor, tripId: Id, proposalId: Id): Promise<void>
  // Whether the proposal already has a #20 card. A press that arrives twice must not post a second one. Optional.
  hasProposalCard?(tripId: Id, proposalId: Id): boolean
  // The #20 message of a proposal, and the proposal a #20 message shows (for the Change it and Plan B buttons pressed on it). Optional.
  proposalCard?(tripId: Id, proposalId: Id): ReviewMessageAddress | null
  proposalAt?(address: ReviewMessageAddress): { tripId: Id; proposalId: Id } | null
}

// A click, or a dialog submit, that the transport has already authenticated.
export type CardInteraction = AuthenticatedReviewInteraction & {
  guildId?: string
  // Values of a submitted dialog, by field ID.
  fields?: Record<string, string>
}

export interface CardTransport extends ReviewMessageTransport {
  // Answers the interaction with a dialog. It must be the first answer, so the transport does not defer these clicks.
  openModal(interaction: CardInteraction, modal: CardModal): Promise<void>
}

// What the bot remembers about each card it posted: which trip and candidate, summary, job or message it stands for.
// `discordStore` (store.ts) persists these in SQLite so cards keep working after a restart.
type Base = { channelId: Id; messageId: Id; tripId: Id; guildId?: string; actorId: Id }
export type CardBinding = Base & (
  | {
    kind: 'scope'; mode: 'first' | 'summary'; anchorMessageId: Id; replyMessageId: Id | null; dismissed?: boolean
    earlier?: EarlierInfo | null; changing?: boolean
    summarizing?: { choice: SummaryChoice; by: Id; jobId: Id; key: Id }; summarized?: SummaryChoice; failure?: string | null
    summaryMessageId?: Id
  }
  | { kind: 'place'; candidateId: Id }
  | { kind: 'clarify'; candidateId: Id; pending?: ClarifyPending | null }
  | { kind: 'summary'; summaryId: Id; decision?: SummaryDecision | null; decisionKey?: Id; generateMessageId?: Id; pollMessageId?: Id }
  | { kind: 'poll'; summaryId: Id }
  // The list of earlier versions a member can ask to restore. `lead` is the one sentence the model wrote in the members' language.
  | { kind: 'restore'; lead?: string | null }
  | {
    kind: 'generate'; jobId: Id; summaryId?: Id; by: Id; proposalId?: Id; reviewMessageId?: Id
    // The accepted plan version when the plan was asked for. A failed card stops offering Try again once a later version is applied.
    baseVersion?: number
    // Set while this request revises a pending proposal (Edit, or a change asked by mention): the draft that goes out of date when the
    // new one lands, and the words asked, so Try again revises it again instead of drafting a second proposal.
    revises?: { proposalId: Id; instruction: string }
  }
)

// A binding before Discord has given it a message ID; the adapter fills in the channel, message and actor.
export type NewCardBinding = CardBinding extends infer B ? B extends unknown ? Omit<B, 'channelId' | 'messageId' | 'actorId'> : never : never

export interface CardStore {
  get(address: ReviewMessageAddress): Promise<CardBinding | null>
  save(binding: CardBinding): Promise<void>
  // Cards waiting on this job: a #19 card, or a summary chooser.
  byJob(jobId: Id): Promise<CardBinding[]>
  // The #11 or #22 cards already posted for a candidate, so a second share redraws them instead of posting another.
  byCandidate(tripId: Id, candidateId: Id): Promise<CardBinding[]>
  // The #12 cards already posted for a summary, so a summary is never posted twice.
  bySummary(tripId: Id, summaryId: Id): Promise<CardBinding[]>
  // The #19 cards that show this proposal, so they can close when it is applied, kept or replaced.
  byProposal(tripId: Id, proposalId: Id): Promise<CardBinding[]>
}

export function jobOf(binding: CardBinding): Id | null {
  if (binding.kind === 'generate') return binding.jobId
  return binding.kind === 'scope' ? binding.summarizing?.jobId ?? null : null
}

export function memoryCardStore(): CardStore {
  const bindings = new Map<Id, CardBinding>()
  return {
    async get(address) {
      const binding = bindings.get(address.messageId)
      return binding && binding.channelId === address.channelId ? structuredClone(binding) : null
    },
    async save(binding) {
      bindings.set(binding.messageId, structuredClone(binding))
    },
    async byJob(jobId) {
      return [...bindings.values()].filter(binding => jobOf(binding) === jobId).map(binding => structuredClone(binding))
    },
    async byCandidate(tripId, candidateId) {
      return [...bindings.values()].filter(binding => binding.tripId === tripId && (binding.kind === 'place' || binding.kind === 'clarify')
        && binding.candidateId === candidateId).map(binding => structuredClone(binding))
    },
    async bySummary(tripId, summaryId) {
      return [...bindings.values()].filter(binding => binding.tripId === tripId && binding.kind === 'summary' && binding.summaryId === summaryId)
        .map(binding => structuredClone(binding))
    },
    async byProposal(tripId, proposalId) {
      return [...bindings.values()].filter(binding => binding.tripId === tripId && binding.kind === 'generate' && binding.proposalId === proposalId)
        .map(binding => structuredClone(binding))
    },
  }
}

// The earliest message the trip may read. `null` means every earlier message is authorised (or that it is unknown and the server caps it).
export type ScopeStart = (actor: Actor, view: TripView) => Promise<Id | null>
