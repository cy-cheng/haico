import type { Id } from '@waymark/contracts'
import type { JobFinished } from '../jobs/queue.js'
import type { CardAdapter } from './card-adapter.js'
import type { CardTrips } from './ports.js'
import type { DiscordStore } from './store.js'

// What the bot says in the channel when a background job ends. The queue calls this for every finished job (see
// `JobQueue.onFinished`); `connectDiscord` (wire.ts) calls it again at start for jobs that ended while the bot was away.
//   ingest, retry_import  → #11 for a resolved place, #22 for one that needs details (or a redraw of the card it already has)
//   summarize             → #12 and the direction poll under it, unless a #18 chooser asked and posts it itself
//   suggest               → one message with the places Waymark found, then a place card for each (the note alone when it found none)
//   plan.*, answer        → redraws the #19 that waits on the job, which moves it to its proposal and posts #20; a proposal asked for in the app
//                           (no #19) gets its #20 here, so the newest proposal always has a card in the channel
// Every step is safe to repeat: posts are claimed in SQLite first and marked posted afterwards (a claim that never got that mark,
// because the process died in between, is taken over at the next catch-up), and card redraws read the committed state.

export type AnnouncerDeps = {
  trips: Pick<CardTrips, 'view' | 'job'>
  cards: Pick<CardAdapter, 'onJobFinished' | 'postCandidateCard' | 'postSuggestions' | 'postNotice' | 'postSummaryCard' | 'postProposal' | 'refresh'>
  store: DiscordStore
  // The guild of a channel, for jump links on the cards. Optional.
  guildOf?: (channelId: Id) => Promise<string | undefined>
  log: (message: string, error?: unknown) => void
}

type Payload = { sourceId?: unknown; request?: unknown }

export function createAnnouncer(deps: AnnouncerDeps) {
  const { trips, cards, store, log } = deps

  // Posts at most once per job. A failed post gives the claim back so the next start can try again.
  async function once(jobId: Id, post: () => Promise<void>): Promise<void> {
    if (!store.claimJob(jobId)) return
    try {
      await post()
      store.markPosted(jobId)
    } catch (error) {
      store.releaseJob(jobId)
      throw error
    }
  }

  async function imported(event: JobFinished): Promise<void> {
    const sourceId = (event.payload as Payload | null)?.sourceId
    if (typeof sourceId !== 'string') return
    await once(event.jobId, async () => {
      const actor = { memberId: event.memberId }
      const view = await trips.view(actor, event.tripId)
      const guildId = await deps.guildOf?.(view.trip.channelId)
      const found = view.memory.candidates.filter(candidate => candidate.state !== 'excluded' && candidate.sourceIds.includes(sourceId))
      // Someone who asked Waymark directly gets the answer under their request, even for a place that already has a card.
      const request = (event.payload as Payload | null)?.request as { targetCandidateId?: unknown } | undefined
      const asked = Boolean(request)
      // A request that changed one saved place already has its card: that card is redrawn with the new place, and no second card is posted.
      const changed = typeof request?.targetCandidateId === 'string'
      for (const candidate of found) {
        const earlier = await store.cards.byCandidate(event.tripId, candidate.id)
        // A place that already has a card gets that card redrawn (it now lists one more source), not a second card.
        for (const card of earlier) await cards.refresh(actor, card).catch(error => log(`Waymark could not redraw card ${card.messageId}.`, error))
        if (!earlier.length || (asked && !changed)) await cards.postCandidateCard(actor, event.tripId, candidate.id, view.trip.channelId, guildId)
      }
    })
  }

  async function summarized(event: JobFinished, summaryId: Id): Promise<void> {
    await once(event.jobId, async () => {
      const actor = { memberId: event.memberId }
      const view = await trips.view(actor, event.tripId)
      await cards.postSummaryCard(actor, event.tripId, summaryId, view.trip.channelId, await deps.guildOf?.(view.trip.channelId))
    })
  }

  // The places a finished suggest job added, read from the trip's job record. A failed job gets a short reply with the reason.
  async function suggested(event: JobFinished): Promise<void> {
    const actor = { memberId: event.memberId }
    const job = await trips.job(actor, event.tripId, event.jobId)
    if (!job || (job.status !== 'succeeded' && job.status !== 'failed')) return
    await once(event.jobId, async () => {
      const view = await trips.view(actor, event.tripId)
      const guildId = await deps.guildOf?.(view.trip.channelId)
      // A failed request from the app is shown in the app; only one asked in the channel is answered there.
      if (job.status === 'failed' && !(event.payload as { fromDiscord?: boolean }).fromDiscord) return
      if (job.status === 'failed') return cards.postNotice(event.tripId, view.trip.channelId, 'Could not find places', job.error.message)
      if (job.result.kind !== 'suggestions') return
      await cards.postSuggestions(actor, event.tripId, job.result.candidateIds, job.result.note, view.trip.channelId, guildId)
    })
  }

  // A plan finished with a proposal that is waiting for a decision: it needs its #20 in the channel even when nobody asked for it there (a member
  // asked in the app, or revised a proposal in the app, and the old card now says "Replaced"). One that already has its card is left alone.
  async function proposed(event: JobFinished): Promise<void> {
    const actor = { memberId: event.memberId }
    const job = await trips.job(actor, event.tripId, event.jobId)
    if (job.status !== 'succeeded' || job.result.kind !== 'proposal' || job.result.applied) return
    const { proposalId } = job.result
    await once(event.jobId, async () => { await cards.postProposal(actor, event.tripId, proposalId) })
  }

  async function announce(event: JobFinished): Promise<void> {
    // A #18 chooser that asked for this summary posts #12 itself when its job finishes. Mark the job handled for it, so a restart does
    // not post the summary a second time once the chooser has moved on.
    if (event.kind === 'summarize' && (await store.cards.byJob(event.jobId)).some(binding => binding.kind === 'scope')) store.markPosted(event.jobId)
    // Cards that wait on this job (#19, a chooser that is summarizing) redraw first.
    await cards.onJobFinished(event.jobId)
    if (event.kind === 'suggest' && event.status !== 'cancelled') return suggested(event)
    if (event.status !== 'succeeded') return
    if (event.kind === 'ingest' || event.kind === 'retry_import') return imported(event)
    if (event.kind === 'plan.draft' || event.kind === 'plan.revise' || event.kind === 'answer') return proposed(event)
    if (event.kind === 'summarize') {
      const summaryId = await finishedSummary(event)
      if (summaryId) return summarized(event, summaryId)
    }
  }

  // The summary a finished job made. The event carries the request, so the result is read from the trip's job record.
  async function finishedSummary(event: JobFinished): Promise<Id | null> {
    const job = await trips.job({ memberId: event.memberId }, event.tripId, event.jobId)
    return job?.status === 'succeeded' && job.result.kind === 'summary' ? job.result.summaryId : null
  }

  return (event: JobFinished) => announce(event).catch(error => log(`Waymark could not announce job ${event.jobId}.`, error))
}
