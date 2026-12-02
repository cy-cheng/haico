import type { AcceptedPlan, Actor, CalendarLink, Id, Itinerary, Proposal, SyncCommand, TripPort, TripView } from '@waymark/contracts'
import { TripError } from '../review/service.js'
import { explainGone } from './gone.js'
import type { BotRun } from './ports.js'
import {
  appHttpsOrigin, buildAlreadySavedNote, buildCalendarLinkNote, buildCancelledNote, buildChangeProposalCard, buildExpiredDialogNote, buildFinishDialog,
  buildSavedNote, buildVersionCard, knownBase,
  parseReviewComponent, type ReviewComponent, type ReviewMessage,
} from './review-cards.js'

export type ReviewMessageAddress = { channelId: Id; messageId: Id }
// `proposal` is the #20 change card. `version` is the #21 card that Confirm version posts below it.
export type ReviewCardKind = 'proposal' | 'version'
export type ReviewCardBinding = ReviewMessageAddress & { tripId: Id; proposalId: Id; card?: ReviewCardKind }
type Card = Required<ReviewCardBinding>
// An ephemeral Save & finish dialog, opened from the #21 card `versionCard`.
export type ReviewDialog = ReviewMessageAddress & { tripId: Id; versionCard: Id; planVersion: number }
type Dialog = ReviewDialog & { createdAt?: number }

// Where the adapter keeps what it must not forget across a restart: which messages are #20 and #21 cards, and the open
// Save & finish dialogs. Synchronous because the adapter registers cards while it handles a click.
export interface ReviewStore {
  saveCard(card: Required<ReviewCardBinding>): void
  cards(): Required<ReviewCardBinding>[]
  saveDialog(dialog: ReviewDialog, createdAt: number): void
  dialog(address: ReviewMessageAddress): (ReviewDialog & { createdAt: number }) | null
}

export type ReviewAdapterOptions = {
  // Signs a download link for one member and one accepted version. Without it, Download .ics answers that it is unavailable.
  calendarLinks?: (tripId: Id, version: number, memberId: Id) => CalendarLink
  store?: ReviewStore
  // How long a Save & finish dialog works. Discord's private messages stop answering after 15 minutes anyway.
  dialogTtlMs?: number
  now?: () => number
  // Called after Apply or Keep original went through, so other cards that show the proposal (the #19 draft card) can close.
  onProposalChanged?: (actor: Actor, tripId: Id, proposalId: Id) => Promise<void>
}

// The transport has already authenticated the event and resolved the clicker's member ID.
export type AuthenticatedReviewInteraction = ReviewMessageAddress & {
  id: Id
  memberId: Id
  customId: unknown
}

export interface ReviewMessageTransport {
  editMessage(address: ReviewMessageAddress, message: ReviewMessage): Promise<void>
  // Sends a new message to the channel.
  postMessage(channelId: Id, message: ReviewMessage): Promise<ReviewMessageAddress>
  // Answers the interaction with an ephemeral message (flags 64) that only the clicker sees.
  replyPrivately(interaction: AuthenticatedReviewInteraction, message: ReviewMessage): Promise<ReviewMessageAddress>
  // Replaces the ephemeral message whose button was clicked.
  updateReply(interaction: AuthenticatedReviewInteraction, message: ReviewMessage): Promise<void>
}

type ReviewTrips = Pick<TripPort, 'forChannel' | 'view' | 'proposal'> & { run: BotRun } & {
  // Any accepted version of the trip, including archived ones, read with the actor's access.
  acceptedVersion(actor: Actor, tripId: Id, version: number): Promise<AcceptedPlan>
}

const cardActions: Record<ReviewCardKind, ReadonlySet<ReviewComponent['action']>> = {
  proposal: new Set(['apply', 'reject', 'version']),
  version: new Set(['confirm', 'unconfirm', 'finish', 'download']),
}

function wrongCard(): never {
  throw new TripError(403, 'FORBIDDEN', 'This action does not belong to a review card you can access.')
}

function staleVersion(view: TripView): never {
  throw new TripError(409, 'STALE_BASE', 'Refresh this trip and review the new version.',
    { planVersion: view.accepted?.version ?? 0, memoryRevision: view.memory.revision })
}

export function createReviewAdapter(trips: ReviewTrips, transport: ReviewMessageTransport, appOrigin: string, options: ReviewAdapterOptions = {}) {
  const origin = appHttpsOrigin(appOrigin)
  const now = options.now ?? Date.now
  const dialogTtlMs = options.dialogTtlMs ?? 15 * 60 * 1000
  const bindings = new Map<Id, Card>()
  const versionCards = new Map<Id, Id>() // #20 message ID → the #21 message posted below it
  const dialogs = new Map<Id, Dialog>()
  const edits = new Map<Id, Promise<void>>()

  function register(binding: ReviewCardBinding): void {
    const card: Card = { ...binding, card: binding.card ?? 'proposal' }
    if (card.card !== 'proposal' && card.card !== 'version') throw new Error('Unknown review card kind.')
    const prior = bindings.get(card.messageId)
    if (prior && (prior.channelId !== card.channelId || prior.tripId !== card.tripId || prior.proposalId !== card.proposalId
      || prior.card !== card.card)) {
      throw new Error('A review message cannot be rebound to another channel, trip, proposal, or card.')
    }
    bindings.set(card.messageId, card)
    options.store?.saveCard(card)
    // A restarted bot can re-register both cards in either order; link them so Confirm version does not post twice.
    const sameReview = (other: Card) => other.channelId === card.channelId && other.tripId === card.tripId && other.proposalId === card.proposalId
    for (const other of bindings.values()) {
      if (!sameReview(other)) continue
      if (card.card === 'version' && other.card === 'proposal' && !versionCards.has(other.messageId)) versionCards.set(other.messageId, card.messageId)
      if (card.card === 'proposal' && other.card === 'version' && !versionCards.has(card.messageId)) versionCards.set(card.messageId, other.messageId)
    }
  }

  // Registers the cards a previous run saved, so their buttons keep working after a restart.
  function restore(): number {
    const saved = options.store?.cards() ?? []
    for (const card of saved) register(card)
    return saved.length
  }

  function originalCard(address: ReviewMessageAddress): Card {
    const card = bindings.get(address.messageId)
    if (!card || card.channelId !== address.channelId) return wrongCard()
    return card
  }

  async function checkChannel(actor: Actor, card: Card): Promise<void> {
    const trip = await trips.forChannel(actor, card.channelId)
    if (trip?.id !== card.tripId || trip.channelId !== card.channelId) {
      await explainGone(trips, actor, card.tripId)
      wrongCard()
    }
  }

  async function inMessageOrder<T>(messageId: Id, work: () => Promise<T>): Promise<T> {
    // An older Discord edit must finish before the next fresh read for that message.
    const task = (edits.get(messageId) ?? Promise.resolve()).then(work)
    const tail = task.then(() => {}, () => {})
    edits.set(messageId, tail)
    try {
      return await task
    } finally {
      if (edits.get(messageId) === tail) edits.delete(messageId)
    }
  }

  async function baseItinerary(actor: Actor, view: TripView, proposal: Proposal): Promise<Itinerary | null> {
    const known = knownBase(view, proposal)
    if (known) return known
    try {
      return (await trips.acceptedVersion(actor, view.trip.id, proposal.base.planVersion)).itinerary
    } catch (err) {
      if (err instanceof TripError && err.code === 'NOT_FOUND') return null
      throw err
    }
  }

  async function render(actor: Actor, card: Card): Promise<{ message: ReviewMessage; view: TripView }> {
    let proposal = await trips.proposal(actor, card.tripId, card.proposalId)
    let view = await trips.view(actor, card.tripId)
    if (proposal.status === 'pending' && !view.pending.some(item => item.id === card.proposalId)) {
      // Another surface closed the proposal between the two reads.
      proposal = await trips.proposal(actor, card.tripId, card.proposalId)
      view = await trips.view(actor, card.tripId)
    }
    if (view.trip.id !== card.tripId || view.trip.channelId !== card.channelId) wrongCard()
    const base = await baseItinerary(actor, view, proposal)
    const message = card.card === 'version'
      ? buildVersionCard(view, proposal, origin, base)
      : buildChangeProposalCard(view, proposal, origin, base)
    return { message, view }
  }

  async function repaint(actor: Actor, card: Card): Promise<{ message: ReviewMessage; view: TripView }> {
    const painted = await render(actor, card)
    await transport.editMessage({ channelId: card.channelId, messageId: card.messageId }, painted.message)
    return painted
  }

  async function repaintVersionCard(actor: Actor, proposalCard: Card): Promise<void> {
    const below = bindings.get(versionCards.get(proposalCard.messageId) ?? '')
    if (below) await inMessageOrder(below.messageId, () => repaint(actor, below))
  }

  async function run(actor: Actor, card: Card, command: SyncCommand, key: Id): Promise<void> {
    try {
      await trips.run(actor, card.tripId, command, key)
    } catch (err) {
      if (err instanceof TripError && (err.code === 'STALE_BASE' || err.code === 'ALREADY_DECIDED')) {
        await repaint(actor, card)
      }
      throw err
    }
  }

  async function acceptedProposal(actor: Actor, card: Card, planVersion: number): Promise<void> {
    const proposal = await trips.proposal(actor, card.tripId, card.proposalId)
    if (proposal.status !== 'accepted' || planVersion !== proposal.base.planVersion + 1) wrongCard()
  }

  // Confirm version records the clicker's confirmation, then shows #21 once below #20.
  async function confirmVersion(actor: Actor, card: Card, planVersion: number, key: Id): Promise<void> {
    await run(actor, card, { kind: 'confirm', planVersion }, key)
    if (versionCards.has(card.messageId)) return repaintVersionCard(actor, card)
    const versionCard: Card = { ...card, card: 'version' }
    const { message } = await render(actor, versionCard)
    const posted = await transport.postMessage(card.channelId, message)
    if (posted.channelId !== card.channelId) throw new Error('Discord posted the version card in another channel.')
    register({ ...versionCard, messageId: posted.messageId })
  }

  async function offerFinish(event: AuthenticatedReviewInteraction, actor: Actor, card: Card, planVersion: number) {
    const view = await trips.view(actor, card.tripId)
    const proposal = await trips.proposal(actor, card.tripId, card.proposalId)
    if (view.accepted?.version !== planVersion) {
      await repaint(actor, card)
      staleVersion(view)
    }
    // An older card can still show the button after another member saved.
    if (view.collection === 'paused') {
      await repaint(actor, card)
      await transport.replyPrivately(event, buildAlreadySavedNote(view))
      return
    }
    const reply = await transport.replyPrivately(event, buildFinishDialog(view, proposal))
    if (reply.channelId !== card.channelId) throw new Error('Discord posted the dialog in another channel.')
    const dialog = { ...reply, tripId: card.tripId, versionCard: card.messageId, planVersion }
    dialogs.set(reply.messageId, { ...dialog, createdAt: now() })
    options.store?.saveDialog(dialog, now())
  }

  // The dialog for a private message, from memory or from what a previous run saved. Null when this was never a dialog.
  function dialogAt(address: ReviewMessageAddress): Dialog | null {
    const known = dialogs.get(address.messageId)
    if (known) return known
    const saved = options.store?.dialog(address) ?? null
    if (saved) dialogs.set(saved.messageId, saved)
    return saved
  }

  // Download .ics: a fresh signed link for the member who pressed it, in a private reply.
  async function sendCalendarLink(event: AuthenticatedReviewInteraction, actor: Actor, card: Card, planVersion: number) {
    if (!options.calendarLinks) throw new TripError(422, 'UNSUPPORTED_COMMAND', 'Calendar downloads are not available on this server.')
    // Throws NOT_FOUND for a version that does not exist, and FORBIDDEN for someone who cannot read this trip.
    await trips.acceptedVersion(actor, card.tripId, planVersion)
    await transport.replyPrivately(event, buildCalendarLinkNote(planVersion, options.calendarLinks(card.tripId, planVersion, actor.memberId)))
  }

  async function answerDialog(event: AuthenticatedReviewInteraction, actor: Actor,
    component: Extract<ReviewComponent, { planVersion: number }>): Promise<boolean> {
    const dialog = dialogAt(event)
    if (!dialog || dialog.channelId !== event.channelId || dialog.tripId !== component.tripId
      || dialog.planVersion !== component.planVersion) return wrongCard()
    const card = bindings.get(dialog.versionCard) ?? wrongCard()
    return inMessageOrder(card.messageId, async () => {
      await checkChannel(actor, card)
      if (dialog.createdAt !== undefined && now() - dialog.createdAt > dialogTtlMs) {
        await transport.updateReply(event, buildExpiredDialogNote())
        return true
      }
      await acceptedProposal(actor, card, component.planVersion)
      if (component.action === 'cancel') {
        await transport.updateReply(event, buildCancelledNote())
        return true
      }
      const current = await trips.view(actor, card.tripId)
      if (current.accepted?.version !== component.planVersion) {
        await repaint(actor, card)
        staleVersion(current)
      }
      await run(actor, card, { kind: 'pause' }, event.id)
      const { view } = await repaint(actor, card)
      await transport.updateReply(event, buildSavedNote(view, component.planVersion))
      return true
    })
  }

  async function refresh(actor: Actor, address: ReviewMessageAddress): Promise<ReviewMessage> {
    const card = originalCard(address)
    return inMessageOrder(card.messageId, async () => {
      await checkChannel(actor, card)
      const { message } = await repaint(actor, card)
      if (card.card === 'proposal') await repaintVersionCard(actor, card)
      return message
    })
  }

  // Redraws every #20 and #21 card of a proposal, for when something else changed it (a revision replaced it).
  async function refreshProposal(actor: Actor, tripId: Id, proposalId: Id): Promise<void> {
    for (const card of [...bindings.values()].filter(item => item.tripId === tripId && item.proposalId === proposalId)) {
      await refresh(actor, card).catch(() => undefined)
    }
  }

  async function handle(event: AuthenticatedReviewInteraction): Promise<boolean> {
    const component = parseReviewComponent(event.customId)
    if (!component || !/^[1-9]\d{0,19}$/.test(event.id)) return false
    const actor = { memberId: event.memberId }
    if (component.action === 'save' || component.action === 'cancel') return answerDialog(event, actor, component)
    const card = originalCard(event)
    if (component.tripId !== card.tripId || !cardActions[card.card].has(component.action)
      || ('proposalId' in component && component.proposalId !== card.proposalId)) return wrongCard()
    const id = event.id
    const handled = await inMessageOrder(card.messageId, async () => {
      await checkChannel(actor, card)
      if ('proposalId' in component) {
        await run(actor, card, { kind: 'decide', proposalId: card.proposalId, action: component.action }, id)
      } else {
        const { action, planVersion } = component
        await acceptedProposal(actor, card, planVersion)
        if (action === 'version') {
          await confirmVersion(actor, card, planVersion, id)
          return true
        }
        if (action === 'finish') {
          await offerFinish(event, actor, card, planVersion)
          return true
        }
        if (action === 'download') {
          await sendCalendarLink(event, actor, card, planVersion)
          return true
        }
        if (action !== 'confirm' && action !== 'unconfirm') return wrongCard()
        await run(actor, card, { kind: action, planVersion }, id)
      }
      // `run` can return the cached result of a retry, not the current trip.
      await repaint(actor, card)
      return true
    })
    // After the card's own redraw and outside its queue, so the other cards can read the committed state.
    if ('proposalId' in component) await options.onProposalChanged?.(actor, card.tripId, card.proposalId).catch(() => undefined)
    return handled
  }

  return { register, restore, refresh, refreshProposal, handle }
}
