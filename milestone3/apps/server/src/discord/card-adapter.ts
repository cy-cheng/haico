import type { Actor, AsyncCommand, Candidate, Id, JobRef, MemoryEdit, Place, PlaceBranch, Proposal, SavedSummary, ScopedSource, Source, SyncCommand, TripView } from '@waymark/contracts'
import { TripError } from '../review/service.js'
import { explainGone } from './gone.js'
import {
  buildBranchPicker, buildClarifyCard, buildEditModal, buildMergedCard, buildRestoreCard, earlierVersions, buildErrorNote, buildReplyCard, buildSuggestionsCard, buildGenerateCard, buildNoTripCard, buildNote, buildPlaceCard, buildPlacePicker, buildPollCard, buildScopeCard,
  buildSummaryCard, buildVenueModal, instructionField, isBefore, optionByTarget, parseCardComponent, pollOf, sinceLastSummary, summaryRange, venueField, type CardComponent,
  type EarlierInfo, type GenerateState, type Reaction, type ScopeCardState, type SummaryChoice,
} from './cards.js'
import {
  memoryCardStore, type CardBinding, type NewCardBinding, type CardInteraction, type CardStore, type CardTransport, type CardTrips, type ReviewCards, type ScopeStart,
} from './ports.js'
import type { ReviewMessageAddress } from './review-adapter.js'
import { alternativeOf, appHttpsOrigin, buildChangeProposalCard, type ReviewMessage } from './review-cards.js'
import { resemblesQuery, similarNames } from '../links/maps.js'
import { dayFromText } from '../planner/day-scope.js'
import { tripDates } from '../planner/time.js'

export type Mention = {
  channelId: Id; messageId: Id; guildId?: string; memberId: Id
  // The message the mention replied to, if it was a reply.
  replyToMessageId?: Id | null
  // Set when the mention said something beyond the bot's name (see `requestOf` in messages.ts): it is read and acted on.
  request?: {
    text: string; repliedText: string | null; hasLinks: boolean
    // The mention as a message to import, with the replied message's words, links and files.
    share: { source: Source; media: ScopedSource['media'] }
  }
}

export type CardAdapterOptions = {
  trips: CardTrips
  transport: CardTransport
  appOrigin: string
  // Posts finished drafts as #20 cards. Without it #19 only links to the proposal in the app.
  review?: ReviewCards
  store?: CardStore
  scopeStart?: ScopeStart
  // How many earlier messages Waymark could read from here, for the "Include earlier messages" button. Optional.
  earlierMessages?: (actor: Actor, mention: Mention) => Promise<EarlierInfo | null>
  // How often #19 and the summary chooser re-read their job. 0 leaves that to `refresh` and `onJobFinished`.
  pollIntervalMs?: number
  maxPolls?: number
}

type Binding<K extends CardBinding['kind']> = Extract<CardBinding, { kind: K }>

function wrongCard(): never {
  throw new TripError(403, 'FORBIDDEN', 'This action does not belong to a card you can access.')
}

function hasCode(error: unknown, code: string): boolean {
  return error instanceof TripError && error.code === code
}

export function discordLink(guildId: string | undefined, address: ReviewMessageAddress): string | null {
  return guildId ? `https://discord.com/channels/${guildId}/${address.channelId}/${address.messageId}` : null
}

export function createCardAdapter(options: CardAdapterOptions) {
  const { trips, transport } = options
  const origin = appHttpsOrigin(options.appOrigin)
  const store = options.store ?? memoryCardStore()
  const pollMs = options.pollIntervalMs ?? 0
  const maxPolls = options.maxPolls ?? 100
  const queues = new Map<Id, Promise<void>>()
  const pickers = new Map<Id, { cardMessageId: Id; channelId: Id; tripId: Id; candidateId: Id; memberId: Id; places: Place[] }>()
  // The private list of a place's other branches, by the message that shows it. Like `pickers`, it lives in memory for a while only.
  const branchLists = new Map<Id, { cardMessageId: Id; channelId: Id; tripId: Id; candidateId: Id; memberId: Id; branches: PlaceBranch[] }>()
  const sent = new Map<Id, SyncCommand | AsyncCommand>()
  const decided = new Map<Id, unknown>() // interaction ID → the value a toggle chose, so a replay sends the same command
  const timers = new Map<Id, ReturnType<typeof setTimeout>>()
  const polls = new Map<Id, number>()
  let closed = false

  async function inMessageOrder<T>(messageId: Id, work: () => Promise<T>): Promise<T> {
    // An older Discord edit must finish before the next fresh read for that message.
    const task = (queues.get(messageId) ?? Promise.resolve()).then(work)
    const tail = task.then(() => {}, () => {})
    queues.set(messageId, tail)
    try {
      return await task
    } finally {
      if (queues.get(messageId) === tail) queues.delete(messageId)
    }
  }

  function remember<T>(key: Id, value: T): T {
    decided.set(key, value)
    if (decided.size > 500) decided.delete(decided.keys().next().value!)
    return value
  }

  async function checkChannel(actor: Actor, binding: CardBinding): Promise<void> {
    const trip = await trips.forChannel(actor, binding.channelId)
    if (trip?.id !== binding.tripId || trip.channelId !== binding.channelId) {
      await explainGone(trips, actor, binding.tripId)
      wrongCard()
    }
  }

  async function readView(actor: Actor, binding: CardBinding): Promise<TripView> {
    const view = await trips.view(actor, binding.tripId)
    if (view.trip.id !== binding.tripId || view.trip.channelId !== binding.channelId) wrongCard()
    return view
  }

  // Votes and planning requests name their target by intent, so one retry on the newest revision is safe. The command that
  // finally succeeded is remembered per interaction: a replay must send it unchanged, or the server would see a reused key.
  async function send<C extends SyncCommand | AsyncCommand>(actor: Actor, view: TripView, key: Id, build: (view: TripView) => C,
    source?: Source): Promise<C extends SyncCommand ? TripView : JobRef> {
    const run = (cmd: C) => (trips.run as (...args: unknown[]) => Promise<never>)(actor, view.trip.id, cmd, key, source)
    const prior = sent.get(key) as C | undefined
    if (prior) return run(prior)
    let cmd = build(view)
    try {
      const result = await run(cmd)
      sent.set(key, cmd)
      return result
    } catch (err) {
      if (!hasCode(err, 'STALE_BASE')) throw err
      cmd = build(await trips.view(actor, view.trip.id))
      const result = await run(cmd)
      sent.set(key, cmd)
      if (sent.size > 500) sent.delete(sent.keys().next().value!)
      return result
    }
  }

  function editMemory(actor: Actor, view: TripView, edit: MemoryEdit, key: Id): Promise<TripView> {
    return send(actor, view, key, current => ({ kind: 'edit_memory', memoryRevision: current.memory.revision, edit }) as SyncCommand)
  }

  function requestSource(event: CardInteraction, text: string): Source {
    return { id: event.id, authorId: event.memberId, text, url: discordLink(event.guildId, event), at: new Date().toISOString(), origin: 'discord' }
  }

  function planDraft(event: CardInteraction, actor: Actor, view: TripView, text: string): Promise<JobRef> {
    return send(actor, view, event.id, current => ({
      kind: 'plan', base: { planVersion: current.accepted?.version ?? 0, memoryRevision: current.memory.revision },
      request: { kind: 'draft' },
    }) as AsyncCommand, requestSource(event, text))
  }

  function reviseDraft(event: CardInteraction, actor: Actor, view: TripView, instruction: string, replacesProposalId: Id): Promise<JobRef> {
    return send(actor, view, event.id, current => ({
      kind: 'plan', base: { planVersion: current.accepted?.version ?? 0, memoryRevision: current.memory.revision },
      request: { kind: 'revise', instruction }, replacesProposalId,
    }) as AsyncCommand, requestSource(event, instruction))
  }

  async function note(event: CardInteraction, title: string, description?: string): Promise<void> {
    await transport.replyPrivately(event, buildNote(title, description))
  }

  // ------------------------------------------------------------ rendering

  type Rendered = { message: ReviewMessage; binding: CardBinding; waiting: boolean }

  function scopeState(binding: Binding<'scope'>, since: Id | null): ScopeCardState {
    return {
      mode: binding.mode, anchorMessageId: binding.anchorMessageId, replyMessageId: binding.replyMessageId, dismissed: binding.dismissed,
      summarizing: binding.summarizing ? { choice: binding.summarizing.choice, by: binding.summarizing.by } : undefined,
      earlier: binding.earlier, changing: binding.changing,
      summarized: binding.summarized, failure: binding.failure, since,
    }
  }

  async function startOfScope(actor: Actor, view: TripView): Promise<Id | null> {
    if (options.scopeStart) return options.scopeStart(actor, view)
    return view.scope?.mode === 'from_message' ? view.scope.messageId : null
  }

  // A chooser that asked for a summary follows its job: the summary card appears below it once the job has finished.
  async function renderScope(actor: Actor, binding: Binding<'scope'>, view: TripView): Promise<Rendered> {
    let waiting = false
    if (binding.summarizing) {
      const job = await trips.job(actor, binding.tripId, binding.summarizing.jobId)
      if (job.status === 'queued' || job.status === 'running') waiting = true
      else if (job.status === 'succeeded' && job.result.kind === 'summary') {
        const posted = binding.summaryMessageId ? null : await postSummaryCard(actor, binding.tripId, job.result.summaryId, binding.channelId, binding.guildId)
        binding = await save({ ...binding, summarized: binding.summarizing.choice, summarizing: undefined,
          summaryMessageId: binding.summaryMessageId ?? posted?.messageId })
      } else {
        const reason = job.status === 'failed' ? job.error.message : job.status === 'cancelled' ? 'Collection was paused first.'
          : 'The job finished without a summary.'
        binding = await save({ ...binding, summarizing: undefined, failure: reason })
      }
    }
    const since = binding.summarizing || binding.summarized ? null : await startOfScope(actor, view)
    const summaryUrl = binding.summaryMessageId ? discordLink(binding.guildId, { channelId: binding.channelId, messageId: binding.summaryMessageId }) : null
    return { message: buildScopeCard(view, { ...scopeState(binding, since), summaryUrl }, origin), binding, waiting }
  }

  function candidateOf(view: TripView, candidateId: Id): Candidate {
    return view.memory.candidates.find(candidate => candidate.id === candidateId)
      ?? (() => { throw new TripError(404, 'NOT_FOUND', 'That place is no longer in the trip memory.') })()
  }

  function summaryOf(view: TripView, summaryId: Id): SavedSummary {
    return view.memory.summaries.find(summary => summary.id === summaryId)
      ?? (() => { throw new TripError(404, 'NOT_FOUND', 'That summary is no longer in the trip memory.') })()
  }

  // The #20 card of a draft that has just been replaced goes out of date, and so does any #19 that still shows it.
  async function closeReplaced(actor: Actor, tripId: Id, proposalId: Id, except: Id): Promise<void> {
    await options.review?.refreshProposal?.(actor, tripId, proposalId).catch(() => undefined)
    for (const card of await store.byProposal(tripId, proposalId)) {
      if (card.messageId !== except) await refresh(actor, card).catch(() => undefined)
    }
  }

  // #20 for a proposal, posted once and registered with the review adapter (which owns its buttons from then on).
  // `appliedBy` is for a card posted for a change that is already applied (a restore): the member who made it.
  async function postProposalCard(actor: Actor, tripId: Id, channelId: Id, proposalId: Id, appliedBy?: Id): Promise<ReviewMessageAddress> {
    if (!options.review) throw new Error('No review adapter to own the proposal card.')
    const view = await trips.view(actor, tripId)
    const proposal = await trips.proposal(actor, tripId, proposalId)
    const posted = await transport.postMessage(channelId, buildChangeProposalCard(view, proposal, origin))
    if (posted.channelId !== channelId) throw new Error('Discord posted the proposal card in another channel.')
    options.review.register({ ...posted, tripId, proposalId, ...(appliedBy === undefined ? {} : { appliedBy }) })
    // Redraw with the exact base version; the first draw only had what the trip view holds.
    await options.review.refresh(actor, posted).catch(() => undefined)
    return posted
  }

  // The #20 of a proposal: the card that exists, or one posted now. Two callers can ask at once (the #19 that waits on the job and the job
  // announcer, which covers proposals made in the app), so they share one post and the second finds the card the first made.
  const proposalPosts = new Map<string, Promise<ReviewMessageAddress>>()
  function cardForProposal(actor: Actor, tripId: Id, channelId: Id, proposalId: Id, appliedBy?: Id): Promise<ReviewMessageAddress> {
    const key = `${tripId}:${proposalId}`
    const running = proposalPosts.get(key)
    if (running) return running
    const work = (async () => {
      const there = options.review?.proposalCard?.(tripId, proposalId)
      return there ?? postProposalCard(actor, tripId, channelId, proposalId, appliedBy)
    })().finally(() => proposalPosts.delete(key))
    proposalPosts.set(key, work)
    return work
  }

  // A proposal that is waiting for a decision always has its own card in the channel, whoever asked for it: made by a mention (the #19
  // posts it), or by a member in the app (the announcer posts it when the job ends). Returns null for a proposal that is no longer waiting.
  async function postProposal(actor: Actor, tripId: Id, proposalId: Id): Promise<ReviewMessageAddress | null> {
    if (!options.review) return null
    const view = await trips.view(actor, tripId)
    if (view.trip.archived || !view.pending.some(item => item.id === proposalId && item.status === 'pending')) return null
    return cardForProposal(actor, tripId, view.trip.channelId, proposalId)
  }

  async function ensureProposalCard(actor: Actor, binding: Binding<'generate'>, proposalId: Id): Promise<Binding<'generate'>> {
    if (binding.proposalId === proposalId && binding.reviewMessageId) return binding
    if (!options.review) return binding.proposalId === proposalId ? binding : await save({ ...binding, proposalId })
    const posted = await cardForProposal(actor, binding.tripId, binding.channelId, proposalId)
    const { revises, ...rest } = binding
    const next = await save({ ...rest, proposalId, reviewMessageId: posted.messageId })
    if (revises && revises.proposalId !== proposalId) await closeReplaced(actor, binding.tripId, revises.proposalId, binding.messageId)
    return next
  }

  async function renderGenerate(actor: Actor, binding: Binding<'generate'>, view: TripView): Promise<Rendered> {
    const job = await trips.job(actor, binding.tripId, binding.jobId)
    let state: GenerateState
    let waiting = false
    // A request made against an older plan is closed once a newer version has been applied.
    const superseded = binding.baseVersion !== undefined && (view.accepted?.version ?? 0) > binding.baseVersion
    if (job.status === 'succeeded') {
      const result = job.result
      if (result.kind === 'proposal') {
        binding = await ensureProposalCard(actor, binding, result.proposalId)
        const proposal: Proposal = await trips.proposal(actor, binding.tripId, result.proposalId)
        state = { kind: 'ready', proposal, reviewUrl: binding.reviewMessageId
          ? discordLink(binding.guildId, { channelId: binding.channelId, messageId: binding.reviewMessageId }) : null }
      } else if (result.kind === 'answer') {
        state = { kind: 'answered', notes: result.notes }
      } else if (result.kind === 'clarify') {
        state = { kind: 'clarify', question: result.question, options: (result.options ?? []).map(({ id, label }) => ({ id, label })) }
      } else {
        state = { kind: 'failed', reason: 'The job finished without a proposal.', retryJobId: binding.jobId, superseded }
      }
    } else if (job.status === 'failed') {
      state = { kind: 'failed', reason: job.error.message, retryJobId: binding.jobId, superseded }
    } else if (job.status === 'cancelled') {
      state = { kind: 'cancelled' }
    } else {
      waiting = true
      state = { kind: 'working', status: job.status, by: binding.by,
        summaryMessages: view.memory.summaries.find(summary => summary.id === binding.summaryId)?.messageCount }
    }
    return { message: buildGenerateCard(view, state, origin), binding, waiting }
  }

  async function render(actor: Actor, binding: CardBinding): Promise<Rendered> {
    const view = await readView(actor, binding)
    switch (binding.kind) {
      case 'scope': return renderScope(actor, binding, view)
      case 'place': case 'clarify': {
        const candidate = view.memory.candidates.find(item => item.id === binding.candidateId)
        // Merged into another card of the same place.
        if (!candidate) return { message: buildMergedCard(view, origin), binding, waiting: false }
        return { message: binding.kind === 'place' ? buildPlaceCard(view, candidate, origin) : buildClarifyCard(view, candidate, origin, binding.pending), binding, waiting: false }
      }
      case 'summary':
        return { message: buildSummaryCard(view, summaryOf(view, binding.summaryId), origin, binding.decision ?? null), binding, waiting: false }
      case 'poll': {
        const message = buildPollCard(view, summaryOf(view, binding.summaryId))
        if (!message) throw new TripError(404, 'NOT_FOUND', 'That summary no longer has a poll.')
        return { message, binding, waiting: false }
      }
      case 'generate': return renderGenerate(actor, binding, view)
      case 'restore': {
        const versions = await trips.versions?.(actor, binding.tripId) ?? []
        return { message: buildRestoreCard(view, versions, origin, binding.lead), binding, waiting: false }
      }
    }
  }

  async function save<B extends CardBinding>(binding: B): Promise<B> {
    await store.save(binding)
    return binding
  }

  async function repaint(actor: Actor, binding: CardBinding): Promise<Rendered> {
    const rendered = await render(actor, binding)
    await transport.editMessage({ channelId: binding.channelId, messageId: binding.messageId }, rendered.message)
    if (rendered.waiting) watch(rendered.binding)
    else polls.delete(binding.messageId)
    return rendered
  }

  // Follows a job until it settles, redrawing its card each time. The timer is unref'd so it never keeps the process alive.
  function watch(binding: CardBinding): void {
    const key = binding.messageId
    const tries = polls.get(key) ?? 0
    if (!pollMs || closed || timers.has(key) || tries >= maxPolls) return
    polls.set(key, tries + 1)
    const timer = setTimeout(async () => {
      timers.delete(key)
      try {
        const fresh = await store.get(binding)
        if (fresh && !closed) await refresh({ memberId: fresh.actorId }, fresh)
      } catch {
        // The card keeps its last drawing. Try again on the next tick (bounded by maxPolls) in case Discord or the trip was briefly unavailable.
        if (!closed) watch(binding)
      }
    }, pollMs)
    timer.unref?.()
    timers.set(key, timer)
  }

  // Redraws a card from the committed state. B1 calls this when the app changed what a card shows.
  async function refresh(actor: Actor, address: ReviewMessageAddress): Promise<Rendered> {
    const binding = (await store.get(address)) ?? wrongCard()
    return inMessageOrder(binding.messageId, async () => {
      const current = (await store.get(address)) ?? binding
      await checkChannel(actor, current)
      return repaint(actor, current)
    })
  }

  // ------------------------------------------------------------ posting

  async function post(actor: Actor, channelId: Id, binding: NewCardBinding, message: ReviewMessage): Promise<ReviewMessageAddress> {
    const posted = await transport.postMessage(channelId, message)
    if (posted.channelId !== channelId) throw new Error('Discord posted the card in another channel.')
    await store.save({ ...binding, ...posted, actorId: actor.memberId } as CardBinding)
    return posted
  }

  // #11 for a resolved candidate, #22 for one that needs details. B1 calls this once the import has committed.
  async function postCandidateCard(actor: Actor, tripId: Id, candidateId: Id, channelId: Id, guildId?: string): Promise<ReviewMessageAddress> {
    const view = await trips.view(actor, tripId)
    if (view.trip.channelId !== channelId) wrongCard()
    const candidate = candidateOf(view, candidateId)
    const kind = candidate.state === 'unresolved' ? 'clarify' : 'place'
    const message = kind === 'clarify' ? buildClarifyCard(view, candidate, origin) : buildPlaceCard(view, candidate, origin)
    return post(actor, channelId, { kind, tripId, candidateId, guildId }, message)
  }

  // The answer to a suggest job: one message with the note and the places, then the ordinary place card of each (at most five), so members vote
  // on them like on shared places. A job that added nothing gets the note alone.
  async function postSuggestions(actor: Actor, tripId: Id, candidateIds: readonly Id[], note: string, channelId: Id, guildId?: string): Promise<void> {
    const view = await trips.view(actor, tripId)
    if (view.trip.channelId !== channelId) wrongCard()
    const found = candidateIds.flatMap(id => view.memory.candidates.find(item => item.id === id && item.state === 'resolved') ?? []).slice(0, 5)
    if (!found.length) {
      await transport.postMessage(channelId, buildReplyCard('Waymark', note || 'No new places were found.', origin, tripId))
      return
    }
    await transport.postMessage(channelId, buildSuggestionsCard(view, found, note, origin))
    for (const candidate of found) await postCandidateCard(actor, tripId, candidate.id, channelId, guildId)
  }

  async function postNotice(tripId: Id, channelId: Id, title: string, text?: string): Promise<void> {
    await transport.postMessage(channelId, buildReplyCard(title, text, origin, tripId))
  }

  // #12. B1 calls this when a `summarize` job succeeds outside the Discord chooser (for example one started in the app), and the chooser
  // calls it when it finds its own job done. Both can arrive for one summary (a poll tick and the finished-job event, a redraw after a
  // restart), so a summary gets exactly one card: a call that finds one returns it, and calls that overlap share the same post.
  const summaryPosts = new Map<Id, Promise<ReviewMessageAddress>>()
  function postSummaryCard(actor: Actor, tripId: Id, summaryId: Id, channelId: Id, guildId?: string): Promise<ReviewMessageAddress> {
    const key = `${tripId}:${summaryId}`
    const running = summaryPosts.get(key)
    if (running) return running
    const work = (async () => {
      const earlier = (await store.bySummary(tripId, summaryId)).find(card => card.channelId === channelId)
      if (earlier) return { channelId: earlier.channelId, messageId: earlier.messageId }
      const view = await trips.view(actor, tripId)
      if (view.trip.channelId !== channelId) wrongCard()
      const summary = summaryOf(view, summaryId)
      const posted = await post(actor, channelId, { kind: 'summary', tripId, summaryId, guildId }, buildSummaryCard(view, summary, origin))
      // The direction options are their own blue-bar message under the summary. A poll that cannot be drawn must not undo the summary.
      const poll = buildPollCard(view, summary)
      if (poll) {
        const below = await post(actor, channelId, { kind: 'poll', tripId, summaryId, guildId }, poll).catch(() => null)
        if (below) await store.save({ kind: 'summary', ...posted, tripId, summaryId, guildId, actorId: actor.memberId, pollMessageId: below.messageId })
      }
      return posted
    })().finally(() => summaryPosts.delete(key))
    summaryPosts.set(key, work)
    return work
  }

  // #19, posted below the card that asked for the plan and redrawn as its job progresses.
  async function postGenerateCard(actor: Actor, tripId: Id, channelId: Id, jobId: Id, summaryId?: Id, guildId?: string,
    revises?: { proposalId: Id; instruction: string }): Promise<ReviewMessageAddress> {
    const view = await trips.view(actor, tripId)
    if (view.trip.channelId !== channelId) wrongCard()
    const message = buildGenerateCard(view, { kind: 'working', status: 'queued', by: actor.memberId,
      summaryMessages: view.memory.summaries.find(summary => summary.id === summaryId)?.messageCount }, origin)
    const binding = { kind: 'generate' as const, tripId, jobId, summaryId, by: actor.memberId, guildId, baseVersion: view.accepted?.version ?? 0,
      ...(revises ? { revises } : {}) }
    const posted = await post(actor, channelId, binding, message)
    watch({ ...binding, ...posted, actorId: actor.memberId })
    return posted
  }

  // First mention: #18, or a Create-the-trip-in-the-app note when this channel has no trip. While collecting, a mention asks for a summary.
  // A mention that says something is read first (`onRequest`) and only falls back to #18 when it asks for nothing Waymark can do.
  // Returns null when the answer comes later (the place card of a saved place is posted when its import finishes).
  function onMention(mention: Mention & { request?: undefined }): Promise<ReviewMessageAddress>
  function onMention(mention: Mention): Promise<ReviewMessageAddress | null>
  async function onMention(mention: Mention): Promise<ReviewMessageAddress | null> {
    const actor = { memberId: mention.memberId }
    const trip = await trips.forChannel(actor, mention.channelId)
    if (!trip) return transport.postMessage(mention.channelId, buildNoTripCard(origin, { channelId: mention.channelId, ...(mention.guildId && { guildId: mention.guildId }) }))
    let view = await trips.view(actor, trip.id)
    if (mention.request && trips.interpret) {
      try {
        const handled = await onRequest(actor, view, mention, mention.request)
        if (handled !== undefined) return handled
      } catch (error) {
        // Said in the channel, not privately: a message has no private reply. Server errors keep their details to themselves.
        const { flags: _private, ...note } = buildErrorNote(error)
        return transport.postMessage(mention.channelId, note)
      }
      view = await trips.view(actor, trip.id)
    }
    return scopeCard(actor, view, mention)
  }

  // What a mention asked for, done the way the matching button would do it. Undefined: show #18 (asked to collect, or to summarize
  // before collection is on, or said something that is not a place to save or change while nothing is being read yet).
  async function onRequest(actor: Actor, view: TripView, mention: Mention, request: NonNullable<Mention['request']>):
    Promise<ReviewMessageAddress | null | undefined> {
    const tripId = view.trip.id
    const key = mention.messageId
    const source: Source = {
      id: mention.messageId, authorId: actor.memberId, text: request.text || 'Request to Waymark', origin: 'discord',
      url: discordLink(mention.guildId, mention), at: new Date().toISOString(),
    }
    const reply = (title: string, text?: string) => transport.postMessage(mention.channelId, buildReplyCard(title, text, origin, tripId))
    const intent = await trips.interpret!(actor, tripId, { text: request.text, repliedText: request.repliedText, hasLinks: request.hasLinks })
    // Until a scope was chosen Waymark reads nothing, so the first thing it has to offer is #18. Saving, changing and removing places
    // work without it. Anything else gets #18 too, with the answer first when the model wrote one.
    if (!view.scope && view.collection === 'inactive' && !['save_places', 'change_place', 'remove_place', 'restore', 'suggest'].includes(intent.action)) {
      const answer = intent.action === 'question' ? intent.answer : intent.action === 'other' ? intent.answer : null
      if (answer) await reply('Waymark', answer)
      return undefined
    }
    // A change asked while a draft is waiting revises that draft (as Edit does) instead of starting a second proposal.
    // The planner gets the member's own words next to the restatement: the restatement can lose a day number or a place.
    // The source keeps the member's message as written.
    const askPlan = async (restated: string) => {
      const instruction = request.text.trim()
        ? `${restated}\nMember's words: "${request.text.trim().slice(0, 900)}"` : restated
      let revises: { proposalId: Id; instruction: string } | undefined
      const job = await send(actor, view, key, current => {
        const pending = current.pending.filter(proposal => proposal.status === 'pending').at(-1)
        revises = pending ? { proposalId: pending.id, instruction } : undefined
        return {
          kind: 'plan', base: { planVersion: current.accepted?.version ?? 0, memoryRevision: current.memory.revision },
          request: pending || current.accepted ? { kind: 'revise', instruction } : { kind: 'draft', instruction },
          ...(pending ? { replacesProposalId: pending.id } : {}),
        } as AsyncCommand
      }, source)
      return postGenerateCard(actor, tripId, mention.channelId, job.jobId, undefined, mention.guildId, revises)
    }
    switch (intent.action) {
      case 'save_places':
      case 'change_place': {
        if (!trips.requestPlaces) return reply('Saving places is not available', 'This server has no map service set up.')
        await trips.requestPlaces(actor, tripId, request.share, {
          places: intent.places, targetCandidateId: intent.action === 'change_place' ? intent.targetId : null,
        })
        // The #11 or #22 card follows when the place is looked up (jobs.ts).
        return null
      }
      case 'remove_place': {
        const candidate = view.memory.candidates.find(item => item.id === intent.targetId)
        if (!candidate) return undefined
        // A place that is in the plan has to leave the plan too, or it stays scheduled while the reply says it is gone. That is a change to
        // the plan, so it goes through a proposal like any other.
        const pending = view.pending.filter(proposal => proposal.status === 'pending').at(-1)
        const planned = [view.accepted?.itinerary, pending?.preview].some(itinerary => itinerary?.days.some(day =>
          [...day.stops, ...(day.split?.branches.flatMap(branch => branch.stops) ?? [])].some(stop => stop.candidateId === candidate.id)))
        if (planned) return askPlan(`Remove ${candidate.place?.name ?? candidate.label} from the itinerary.`)
        await editMemory(actor, view, { kind: 'exclude', candidateId: candidate.id }, key)
        for (const card of await store.byCandidate(tripId, candidate.id)) await refresh(actor, card).catch(() => undefined)
        return reply(`Removed ${candidate.place?.name ?? candidate.label}`, 'It is off the shortlist. Restore it in the app if that was a mistake.')
      }
      case 'summarize': {
        if (view.collection !== 'active') return undefined
        let choice: SummaryChoice = mention.replyToMessageId ? 'reply' : 'all'
        if (choice === 'reply' && isBefore(mention.replyToMessageId!, await startOfScope(actor, view))) choice = 'all'
        const anchors = { anchorMessageId: mention.messageId, replyMessageId: mention.replyToMessageId ?? null }
        const range = summaryRange(choice, anchors)!
        const job = await trips.run(actor, tripId, { kind: 'summarize', range }, key, { ...source, text: request.text || 'Summarize' })
        // The same chooser a button press would leave behind: it shows the summary below itself when the job is done.
        const binding: NewCardBinding & { kind: 'scope' } = {
          kind: 'scope', tripId, guildId: mention.guildId, mode: 'summary', ...anchors, earlier: null,
          summarizing: { choice, by: actor.memberId, jobId: job.jobId, key },
        }
        const posted = await post(actor, mention.channelId, binding, buildScopeCard(view,
          scopeState({ ...binding, channelId: mention.channelId, messageId: '0', actorId: actor.memberId }, null), origin))
        // The job may already be done; a redraw now catches that, and the job-finished event catches the rest.
        await refresh(actor, posted).catch(() => undefined)
        return posted
      }
      case 'suggest': {
        // The day comes from the member's own words and the restatement, as for a plan request; none means the whole trip.
        const date = dayFromText(`${request.text}\n${intent.instruction}`, tripDates(view.trip.firstDate, view.trip.lastDate))
        try {
          await trips.run(actor, tripId, { kind: 'suggest', text: intent.instruction, ...(date && { date }), fromDiscord: true }, key, source)
        } catch (error) {
          if (hasCode(error, 'UNSUPPORTED_COMMAND')) return reply('Suggestions are not available', 'This server has no web search or map service set up.')
          throw error
        }
        // The places follow as cards when the search is done (jobs.ts).
        return reply('Looking for places', date ? 'Searching the web for places that fit that day. The suggestions will show up here.'
          : 'Searching the web for places that fit the trip. The suggestions will show up here.')
      }
      case 'plan':
        return askPlan(intent.instruction)
      case 'restore': {
        // "Go back to the previous version": the planner only sees the current version, so this is not a plan request. The member picks the
        // version on a card; a press restores it at once, as the next version.
        if (!trips.versions || !options.review) return reply('Going back is not available', 'Open Version history in the app and restore a version there.')
        const versions = await trips.versions(actor, tripId)
        const message = buildRestoreCard(view, versions, origin, intent.answer)
        if (!earlierVersions(versions).length) return transport.postMessage(mention.channelId, message)
        return post(actor, mention.channelId, { kind: 'restore', tripId, guildId: mention.guildId, lead: intent.answer }, message)
      }
      case 'question':
        return reply('Waymark', intent.answer)
      case 'collect':
        return undefined
      case 'other':
        // Words Waymark could not act on get an answer, not the summary chooser: the chooser is for a bare mention.
        return reply('Waymark', intent.answer ?? 'I am not sure what you would like. Mention me with a place to save it, a question, '
          + '"summarize", or a change to the plan. Mention me on its own for the reading and summary options.')
    }
  }

  async function scopeCard(actor: Actor, view: TripView, mention: Mention): Promise<ReviewMessageAddress> {
    const trip = view.trip
    const mode = view.collection === 'active' ? 'summary' : 'first'
    const binding: NewCardBinding & { kind: 'scope' } = {
      kind: 'scope', tripId: trip.id, guildId: mention.guildId, mode,
      anchorMessageId: mention.messageId, replyMessageId: mention.replyToMessageId ?? null,
      earlier: mode === 'first' ? await options.earlierMessages?.(actor, mention).catch(() => null) ?? null : null,
    }
    const state = scopeState({ ...binding, channelId: mention.channelId, messageId: '0', actorId: actor.memberId }, await startOfScope(actor, view))
    return post(actor, mention.channelId, binding, buildScopeCard(view, state, origin))
  }

  // ------------------------------------------------------------ clicks

  async function scopeClick(event: CardInteraction, actor: Actor, binding: Binding<'scope'>, component: CardComponent) {
    const choice: SummaryChoice | undefined = component.action === 'reply' || component.action === 'here' || component.action === 'all'
      ? component.action : undefined
    const view = await readView(actor, binding)
    if (!choice) {
      if (component.target !== binding.anchorMessageId) wrongCard()
      const active = view.collection === 'active'
      if (component.action === 'change') {
        // Reopens the choice. The next pick sends `collect` again with the new scope.
        await repaint(actor, active ? await save({ ...binding, changing: true }) : binding)
        return
      }
      if (component.action === 'later') {
        await repaint(actor, await save(active ? { ...binding, changing: false } : { ...binding, dismissed: true }))
        return
      }
      const mode = component.action === 'now' ? 'from_now' : 'history'
      if (active && (!binding.changing || view.scope?.mode === mode)) {
        // Another member already chose, or the scope would not change. An old card does not widen what Waymark reads.
        await repaint(actor, binding.changing ? await save({ ...binding, changing: false }) : binding)
        if (view.scope?.mode !== mode) {
          await note(event, 'Already collecting', 'Waymark is collecting messages already. Use Change scope on the card to pick another.')
        }
        return
      }
      await trips.run(actor, binding.tripId, { kind: 'collect', scope: { mode } }, event.id)
      await repaint(actor, await save({ ...binding, changing: false }))
      return
    }
    // One-off summary. It only reads what the trip already authorised.
    if (view.collection !== 'active') {
      await repaint(actor, binding)
      return note(event, 'Waymark is not collecting yet', 'Choose where to start on the card first. Then ask for a summary.')
    }
    if (binding.summarizing) {
      if (binding.summarizing.key !== event.id) {
        await note(event, 'Already summarizing', 'A summary is being prepared. It appears below this card when it is ready.')
      }
      return repaint(actor, binding).then(() => undefined)
    }
    if (choice === 'here' && sinceLastSummary(view) === 'nothing') {
      return note(event, 'Nothing new since the last summary', 'Use All earlier to sum up everything again.')
    }
    const range = summaryRange(choice, binding, view)
    if (!range) return note(event, 'Reply to a message first', 'Mention Waymark as a reply to the message the summary should start from.')
    if (choice === 'reply' && component.target !== binding.replyMessageId) wrongCard()
    if (choice !== 'reply' && component.target !== binding.anchorMessageId) wrongCard()
    if (choice === 'reply' && 'messageId' in range && isBefore(range.messageId, await startOfScope(actor, view))) {
      return note(event, 'Before what Waymark may read', 'Pick a later message, or use All earlier to summarize what was authorised.')
    }
    const text = choice === 'all' ? 'Summarize all earlier messages' : choice === 'reply' ? 'Summarize from the replied message' : 'Summarize since the last summary'
    const job = await trips.run(actor, binding.tripId, { kind: 'summarize', range }, event.id, requestSource(event, text))
    const next = await save({ ...binding, failure: null, summarizing: { choice, by: actor.memberId, jobId: job.jobId, key: event.id } })
    await repaint(actor, next)
  }

  async function placeClick(event: CardInteraction, actor: Actor, binding: Binding<'place'>, component: CardComponent) {
    if (component.target !== binding.candidateId) wrongCard()
    const view = await readView(actor, binding)
    const candidate = view.memory.candidates.find(item => item.id === binding.candidateId)
    if (candidate?.state !== 'resolved') {
      await repaint(actor, binding)
      return note(event, 'This place is no longer on the list', 'The card now shows its current state.')
    }
    if (component.action === 'branches') {
      const branches = candidate.alternatives ?? []
      if (!branches.length) {
        await repaint(actor, binding)
        return note(event, 'No other branches', 'This place has no other branch to switch to.')
      }
      const reply = await transport.replyPrivately(event, buildBranchPicker(binding.tripId, candidate, branches))
      branchLists.set(reply.messageId, { cardMessageId: binding.messageId, channelId: binding.channelId, tripId: binding.tripId,
        candidateId: candidate.id, memberId: actor.memberId, branches: [...branches] })
      if (branchLists.size > 200) branchLists.delete(branchLists.keys().next().value!)
      return
    }
    const value = component.action as Reaction
    const mine = candidate.votes.find(vote => vote.memberId === actor.memberId)?.value
    // Pressing your current reaction again clears it. A replay of the same click must not flip it back.
    const next = (decided.has(event.id) ? decided.get(event.id) : remember(event.id, mine === value ? null : value)) as Reaction | null
    await editMemory(actor, view, { kind: 'vote', candidateId: candidate.id, value: next }, event.id)
    await repaint(actor, binding)
  }

  async function clarifyClick(event: CardInteraction, actor: Actor, binding: Binding<'clarify'>, component: CardComponent) {
    if (component.target !== binding.candidateId) wrongCard()
    const view = await readView(actor, binding)
    const candidate = view.memory.candidates.find(item => item.id === binding.candidateId)
    if (candidate?.state !== 'unresolved') {
      // Resolved or skipped elsewhere. The card catches up and the member is told why nothing happened.
      await repaint(actor, binding)
      return note(event, candidate?.state === 'excluded' ? 'Already skipped' : 'Already added',
        'Someone dealt with this share already. The card shows what happened.')
    }
    if (component.action === 'add') return transport.openModal(event, buildVenueModal(binding.tripId, candidate))
    if (component.action === 'skip') {
      await editMemory(actor, view, { kind: 'exclude', candidateId: candidate.id }, event.id)
      return repaint(actor, binding).then(() => undefined)
    }
    if (component.action === 'accept') {
      // Add to shortlist: the place a member found becomes the candidate's place. The source stays on the candidate.
      if (!binding.pending) {
        await repaint(actor, binding)
        return note(event, 'Nothing to add yet', 'Press Add place and search for the venue first.')
      }
      const placeId = binding.pending.placeId
      const after = await editMemory(actor, view, { kind: 'resolve', candidateId: candidate.id, placeId }, event.id)
      // That place was already on the list: the two candidates became one. This card now shows the one that is left, and the other cards
      // of that place are redrawn with the sources and votes that came over.
      if (!after.memory.candidates.some(item => item.id === candidate.id)) {
        const kept = after.memory.candidates.find(item => candidate.sourceIds.length && candidate.sourceIds.every(id => item.sourceIds.includes(id)))
          ?? after.memory.candidates.find(item => item.place?.id === placeId)
        if (kept) {
          const next = await save({ kind: 'place', channelId: binding.channelId, messageId: binding.messageId, tripId: binding.tripId,
            guildId: binding.guildId, actorId: binding.actorId, candidateId: kept.id })
          for (const other of await store.byCandidate(binding.tripId, kept.id)) {
            if (other.messageId !== binding.messageId) await refresh(actor, other).catch(() => undefined)
          }
          return repaint(actor, next).then(() => undefined)
        }
      }
      return repaint(actor, binding).then(() => undefined)
    }
    // The dialog submit: search, then show the result on the card, or let the member pick when several match.
    const query = event.fields?.[venueField]?.trim() ?? ''
    if (query.length < 2 || query.length > 100) return note(event, 'Type the venue or area', 'Use 2 to 100 characters.')
    const places = (await trips.searchPlaces(actor, binding.tripId, query)).slice(0, 5)
    if (!places.length) {
      return note(event, 'No place found', `Nothing matched “${query.slice(0, 60)}”. Try the venue name with its area, or add it in the app.`)
    }
    // One result, or results that are all the same place under one name (branches of a chain, neighbours): Waymark picks the first
    // (closest to the landmark the search named, or Google's best match). The card shows it and Add to shortlist still has to be pressed.
    // Only when that name answers what was typed: a first result that does not ("橘之鄉蜜餞形象館" and "Agrioz Cafe") is a guess, so the
    // member picks from the list.
    if ((places.length === 1 || places.every(place => similarNames(place.name, places[0].name))) && resemblesQuery(places[0].name, query)) {
      return clarified(actor, binding, places[0])
    }
    const reply = await transport.replyPrivately(event, buildPlacePicker(binding.tripId, query, places))
    pickers.set(reply.messageId, { cardMessageId: binding.messageId, channelId: binding.channelId, tripId: binding.tripId,
      candidateId: candidate.id, memberId: actor.memberId, places })
    if (pickers.size > 200) pickers.delete(pickers.keys().next().value!)
  }

  // Shows the found place on #22 as Clarified. Nothing is written to the trip until Add to shortlist.
  async function clarified(actor: Actor, binding: Binding<'clarify'>, place: Place): Promise<void> {
    const area = [place.city, place.address].filter((part): part is string => !!part).join(' · ') || null
    await repaint(actor, await save({ ...binding, pending: { placeId: place.id, name: place.name, area, by: actor.memberId } }))
  }

  async function pickClick(event: CardInteraction, actor: Actor, component: CardComponent) {
    const picker = pickers.get(event.messageId)
    // The list lives in memory only for a little while. An old one, or one already used, just asks the member to search again.
    if (!picker) return note(event, 'That list has expired', 'Press Add place on the card and search again.')
    if (picker.channelId !== event.channelId || picker.tripId !== component.tripId || picker.memberId !== actor.memberId) wrongCard()
    const place = picker.places[Number(component.target)] ?? wrongCard()
    const first = await store.get({ channelId: picker.channelId, messageId: picker.cardMessageId })
    if (first?.kind !== 'clarify') return wrongCard()
    await inMessageOrder(first.messageId, async () => {
      const binding = (await store.get(first)) as Binding<'clarify'>
      await checkChannel(actor, binding)
      const view = await readView(actor, binding)
      if (view.memory.candidates.find(item => item.id === picker.candidateId)?.state !== 'unresolved') {
        await repaint(actor, binding)
        return transport.updateReply(event, buildNote('Already dealt with', 'Someone added or skipped this share first.'))
      }
      pickers.delete(event.messageId)
      await clarified(actor, binding, place)
      await transport.updateReply(event, buildNote('✓ Place picked', 'The card above shows it. Press Add to shortlist there.'))
    })
  }

  // A button of the private branch list: the place switches to that branch for everyone, as a correction by the member who pressed it,
  // and the public card is redrawn. The votes, notes and sources stay on the candidate.
  async function switchClick(event: CardInteraction, actor: Actor, component: CardComponent) {
    const list = branchLists.get(event.messageId)
    if (!list) return note(event, 'That list has expired', 'Press Other branches on the card again.')
    if (list.channelId !== event.channelId || list.tripId !== component.tripId || list.memberId !== actor.memberId) wrongCard()
    const branch = list.branches[Number(component.target)] ?? wrongCard()
    const first = await store.get({ channelId: list.channelId, messageId: list.cardMessageId })
    if (first?.kind !== 'place') return wrongCard()
    await inMessageOrder(first.messageId, async () => {
      const binding = (await store.get(first)) as Binding<'place'>
      await checkChannel(actor, binding)
      const view = await readView(actor, binding)
      const candidate = view.memory.candidates.find(item => item.id === list.candidateId)
      if (candidate?.state !== 'resolved') {
        await repaint(actor, binding)
        return transport.updateReply(event, buildNote('This place is no longer on the list', 'The card shows its current state.'))
      }
      if (candidate.place?.id === branch.id) {
        branchLists.delete(event.messageId)
        return transport.updateReply(event, buildNote('Already on this branch', 'Someone switched to it first.'))
      }
      if (!candidate.alternatives?.some(item => item.id === branch.id)) {
        await repaint(actor, binding)
        return transport.updateReply(event, buildNote('That list is out of date', 'Press Other branches on the card for the current ones.'))
      }
      await editMemory(actor, view, { kind: 'switch_branch', candidateId: candidate.id, placeId: branch.id }, event.id)
      branchLists.delete(event.messageId)
      for (const other of await store.byCandidate(binding.tripId, candidate.id)) {
        if (other.messageId !== binding.messageId) await refresh(actor, other).catch(() => undefined)
      }
      await repaint(actor, binding)
      // The itinerary keeps the stop on this place, which now shows the new branch. Its travel times are made again by the next plan.
      const planned = JSON.stringify(view.accepted ?? null).includes(candidate.id)
      await transport.updateReply(event, buildNote(`✓ Switched to ${branch.name}`, planned
        ? 'This place is in the plan, so the plan now shows this branch. Ask for a plan change to update the travel times.'
        : 'The card above shows it. Anyone can switch it back from Other branches.'))
    })
  }

  // The direction options under a summary. Pressing your option again clears your vote; another option moves it.
  async function pollClick(event: CardInteraction, actor: Actor, binding: Binding<'poll'>, component: CardComponent) {
    const view = await readView(actor, binding)
    const summary = summaryOf(view, binding.summaryId)
    const poll = pollOf(summary)
    const option = poll ? optionByTarget(poll.options, component.target) : undefined
    if (!poll || !option) {
      await repaint(actor, binding)
      return note(event, 'That option is gone', 'The card now shows the current options.')
    }
    const mine = option.voterIds.includes(actor.memberId)
    const next = (decided.has(event.id) ? decided.get(event.id) : remember(event.id, mine ? null : option.id)) as Id | null
    await editMemory(actor, view, { kind: 'vote_option', summaryId: summary.id, pollId: poll.id, optionId: next }, event.id)
    await repaint(actor, binding)
  }

  async function summaryClick(event: CardInteraction, actor: Actor, binding: Binding<'summary'>, component: CardComponent) {
    const view = await readView(actor, binding)
    if (component.target !== binding.summaryId) wrongCard()
    const want = component.action === 'plan' ? 'plan' : 'memory'
    if (binding.decision) {
      await repaint(actor, binding)
      // The same click arriving again is a replay and stays quiet. Anyone else is told what was chosen.
      if (binding.decisionKey !== event.id) {
        await note(event, binding.decision === 'plan' ? 'Plan already requested' : 'Kept in memory only',
          binding.decision === 'plan' ? 'A plan is being generated from this summary.' : 'A member chose Memory only for this summary.')
      }
      return
    }
    if (want === 'memory') {
      const next = await save({ ...binding, decision: 'memory', decisionKey: event.id })
      return repaint(actor, next).then(() => undefined)
    }
    const job = await planDraft(event, actor, view, 'Generate a plan from the discussion summary')
    const next = await save({ ...binding, decision: 'plan', decisionKey: event.id })
    await repaint(actor, next)
    const generated = await postGenerateCard(actor, binding.tripId, binding.channelId, job.jobId, binding.summaryId, binding.guildId)
    await save({ ...next, generateMessageId: generated.messageId })
  }

  // Restore vN: the same restore_version command the app's "Restore this version" sends, run as the member who pressed. A member's own change
  // is applied at once as the next version (the group acts as one), so the card posted is the applied #20 saying which version came back. A
  // pending proposal is replaced, so only one change is live.
  async function restoreClick(event: CardInteraction, actor: Actor, binding: Binding<'restore'>, component: CardComponent) {
    const version = Number(component.target)
    const view = await readView(actor, binding)
    const versions = await trips.versions?.(actor, binding.tripId) ?? []
    if (!Number.isSafeInteger(version) || version < 1 || !options.review) wrongCard()
    const wanted = versions.find(item => item.version === version)
    if (!wanted || wanted.current) {
      await repaint(actor, binding)
      return note(event, wanted ? `v${version} is the current version` : `v${version} is not available`, 'The card shows the versions that can be restored.')
    }
    let replaced: Id | undefined
    const ref = await send(actor, view, event.id, current => {
      const pending = current.pending.filter(proposal => proposal.status === 'pending').at(-1)
      replaced = pending?.id
      return {
        kind: 'plan', base: { planVersion: current.accepted?.version ?? 0, memoryRevision: current.memory.revision },
        request: { kind: 'manual', changes: [{ kind: 'restore_version', version }] }, ...(pending ? { replacesProposalId: pending.id } : {}),
      } as AsyncCommand
    }, requestSource(event, `Restore version ${version}`))
    const job = await trips.job(actor, binding.tripId, ref.jobId)
    if (job.status === 'failed') return note(event, `Could not restore v${version}`, job.error.message)
    if (job.status !== 'succeeded' || job.result.kind !== 'proposal') {
      return note(event, `Restoring v${version}`, 'The change is being prepared. It appears in the channel when it is ready.')
    }
    // A replayed press finds the proposal's card already posted.
    if (options.review?.hasProposalCard?.(binding.tripId, job.result.proposalId)) return
    await cardForProposal(actor, binding.tripId, binding.channelId, job.result.proposalId, job.result.applied ? actor.memberId : undefined)
    if (replaced && replaced !== job.result.proposalId) await closeReplaced(actor, binding.tripId, replaced, '')
  }

  async function generateClick(event: CardInteraction, actor: Actor, binding: Binding<'generate'>, component: CardComponent) {
    const view = await readView(actor, binding)
    if (component.action === 'edit' || component.action === 'revise') return editDraft(event, actor, binding, component, view)
    const job = await trips.job(actor, binding.tripId, binding.jobId)
    let next: JobRef
    if (component.action === 'retry') {
      if (component.target !== binding.jobId || job.status !== 'failed') {
        await repaint(actor, binding)
        return note(event, 'Already retried', 'The card shows the newest attempt.')
      }
      if (binding.baseVersion !== undefined && (view.accepted?.version ?? 0) > binding.baseVersion) {
        await repaint(actor, binding)
        return note(event, 'A newer plan was applied', 'This request is closed. Ask for a change to the current plan instead.')
      }
      // A request that revised a draft revises it again while that draft is still waiting; otherwise it starts a plan.
      const waiting = binding.revises && view.pending.some(proposal => proposal.id === binding.revises!.proposalId && proposal.status === 'pending')
      next = waiting
        ? await reviseDraft(event, actor, view, binding.revises!.instruction, binding.revises!.proposalId)
        : await planDraft(event, actor, view, 'Try generating the plan again')
    } else {
      const option = job.status === 'succeeded' && job.result.kind === 'clarify' && job.result.options
        ? optionByTarget(job.result.options, component.target) : undefined
      if (!option) {
        await repaint(actor, binding)
        return note(event, 'That question was already answered', 'The card shows the newest attempt.')
      }
      next = await trips.run(actor, binding.tripId, { kind: 'answer', jobId: binding.jobId, optionId: option.id }, event.id,
        requestSource(event, option.label))
    }
    await repaint(actor, await save({ ...binding, jobId: next.jobId, by: actor.memberId, actorId: actor.memberId, baseVersion: view.accepted?.version ?? 0 }))
  }

  // Edit opens a dialog for what should change; its submit asks for a revised draft that replaces the pending proposal.
  async function editDraft(event: CardInteraction, actor: Actor, binding: Binding<'generate'>, component: CardComponent, view: TripView) {
    const proposal = binding.proposalId ? await trips.proposal(actor, binding.tripId, binding.proposalId) : null
    if (!proposal || proposal.id !== component.target || proposal.status !== 'pending') {
      await repaint(actor, binding)
      return note(event, 'This draft is closed', 'Apply, keep or edit the newest proposal instead.')
    }
    if (component.action === 'edit') return transport.openModal(event, buildEditModal(binding.tripId, proposal.id))
    const instruction = event.fields?.[instructionField]?.trim() ?? ''
    if (instruction.length < 3 || instruction.length > 1000) return note(event, 'Say what should change', 'Use 3 to 1000 characters.')
    const job = await reviseDraft(event, actor, view, instruction, proposal.id)
    const replaced = binding.reviewMessageId
    await repaint(actor, await save({ ...binding, jobId: job.jobId, by: actor.memberId, actorId: actor.memberId, baseVersion: view.accepted?.version ?? 0,
      revises: { proposalId: proposal.id, instruction }, proposalId: undefined, reviewMessageId: undefined }))
    // The old #20 card is redrawn once the revised draft replaces it (ensureProposalCard); this redraw shows it while the new one is made.
    if (replaced) await options.review?.refresh(actor, { channelId: binding.channelId, messageId: replaced }).catch(() => undefined)
  }

  // Change it (a dialog for what should change, then a revised proposal) and Plan B (the planner's own alternative, in one tap) on a proposal card.
  // Both ask for a revision that replaces this proposal; a "Working" card follows the job, and when it ends the new proposal gets its own card and
  // this one says it was replaced.
  async function proposalCardClick(event: CardInteraction, actor: Actor, shown: { tripId: Id; proposalId: Id }, component: CardComponent) {
    if (component.tripId !== shown.tripId || component.target !== shown.proposalId) wrongCard()
    const trip = await trips.forChannel(actor, event.channelId)
    if (trip?.id !== shown.tripId || trip.channelId !== event.channelId) {
      await explainGone(trips, actor, shown.tripId)
      wrongCard()
    }
    const view = await trips.view(actor, shown.tripId)
    const proposal = await trips.proposal(actor, shown.tripId, shown.proposalId)
    if (proposal.status !== 'pending') {
      await options.review?.refresh(actor, event).catch(() => undefined)
      return note(event, 'This proposal is closed', 'Use the newest proposal card instead.')
    }
    if (component.action === 'edit') return transport.openModal(event, buildEditModal(shown.tripId, proposal.id))
    let instruction: string
    if (component.action === 'planb') {
      const alternative = alternativeOf(proposal)
      if (!alternative) return note(event, 'Plan B is not available', 'This proposal has no alternative. Use Change it to say what should differ.')
      instruction = alternative.instruction
    } else {
      instruction = event.fields?.[instructionField]?.trim() ?? ''
      if (instruction.length < 3 || instruction.length > 1000) return note(event, 'Say what should change', 'Use 3 to 1000 characters.')
    }
    const job = await reviseDraft(event, actor, view, instruction, proposal.id)
    await postGenerateCard(actor, shown.tripId, event.channelId, job.jobId, undefined, event.guildId, { proposalId: proposal.id, instruction })
  }

  // False when the ID is not one of these cards' buttons. Errors are TripErrors for the transport to show privately.
  async function handle(event: CardInteraction): Promise<boolean> {
    const component = parseCardComponent(event.customId)
    if (!component || !/^[1-9]\d{0,19}$/.test(event.id)) return false
    const actor = { memberId: event.memberId }
    if (component.kind === 'clarify' && component.action === 'pick') {
      await pickClick(event, actor, component)
      return true
    }
    if (component.kind === 'place' && component.action === 'switch') {
      await switchClick(event, actor, component)
      return true
    }
    // No card is known for this message (copied elsewhere, or posted before a restart without a persistent store).
    const binding = await store.get(event)
    if (!binding) {
      // Change it and Plan B sit on the proposal card (#20), which has no card binding of its own: the review adapter knows which proposal it shows.
      const shown = component.kind === 'generate' && ['edit', 'revise', 'planb'].includes(component.action) ? options.review?.proposalAt?.(event) : null
      if (!shown) return false
      await inMessageOrder(event.messageId, () => proposalCardClick(event, actor, shown, component))
      return true
    }
    if (binding.tripId !== component.tripId || binding.kind !== component.kind) wrongCard()
    await inMessageOrder(binding.messageId, async () => {
      // Read again inside the queue: an earlier click may have changed the card's state.
      const current = (await store.get(binding)) ?? binding
      await checkChannel(actor, current)
      switch (current.kind) {
        case 'scope': return scopeClick(event, actor, current, component)
        case 'place': return placeClick(event, actor, current, component)
        case 'clarify': return clarifyClick(event, actor, current, component)
        case 'summary': return summaryClick(event, actor, current, component)
        case 'poll': return pollClick(event, actor, current, component)
        case 'generate': return generateClick(event, actor, current, component)
        case 'restore': return restoreClick(event, actor, current, component)
      }
    })
    return true
  }

  // The #19 cards that show a proposal redraw when it is applied, kept or replaced (the #20 adapter calls this after a decision).
  async function refreshProposal(actor: Actor, tripId: Id, proposalId: Id): Promise<void> {
    for (const card of await store.byProposal(tripId, proposalId)) await refresh(actor, card).catch(() => undefined)
  }

  // A place's cards redraw after an edit made in the app (a vote, a note, removing or restoring it, another branch), as a button would.
  async function refreshCandidate(actor: Actor, tripId: Id, candidateId: Id): Promise<void> {
    for (const card of await store.byCandidate(tripId, candidateId)) await refresh(actor, card).catch(() => undefined)
  }

  // B1's job runner calls this when a job settles, so its #19 card (or summary chooser) updates without waiting for a poll.
  async function onJobFinished(jobId: Id): Promise<void> {
    for (const binding of await store.byJob(jobId)) {
      await refresh({ memberId: binding.actorId }, binding).catch(() => undefined)
    }
  }

  function close(): void {
    closed = true
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
  }

  return {
    handle, onMention, postCandidateCard, postSuggestions, postNotice, postSummaryCard, postGenerateCard, postProposal, onJobFinished, refreshProposal, refreshCandidate, close,
    refresh: async (actor: Actor, address: ReviewMessageAddress) => (await refresh(actor, address)).message,
  }
}

export type CardAdapter = ReturnType<typeof createCardAdapter>
