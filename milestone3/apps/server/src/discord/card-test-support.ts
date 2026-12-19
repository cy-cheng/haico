import type { Actor, AsyncCommand, Command, Job, Place, Proposal, Source, TripView } from '@waymark/contracts'
import { TripError } from '../review/service.js'
import { createCardAdapter, type CardAdapterOptions } from './card-adapter.js'
import type { CardModal } from './cards.js'
import type { CardInteraction, CardTransport, CardTrips, ReviewCards } from './ports.js'
import type { ReviewMessageAddress } from './review-adapter.js'
import type { ReviewMessage } from './review-cards.js'

// A fake TripPort and a fake Discord transport for the card tests. No database, no network, no Discord.

export const appOrigin = 'https://waymark.example.test'
export const channelId = '700000000000000001'
export const guildId = '800000000000000001'
export const tripId = 'taipei'
export const mia = { memberId: 'mia' }
export const alex = { memberId: 'alex' }
export const ben = { memberId: 'ben' }
export const stranger = { memberId: 'stranger' }

let counter = 100_000_000_000_000
export const snowflake = () => String(++counter)

export function demoView(overrides: Partial<TripView> = {}): TripView {
  return {
    trip: { id: tripId, name: 'New Taipei in November', channelId, timezone: 'Asia/Taipei', firstDate: '2026-11-20', lastDate: '2026-11-22' },
    members: [{ id: 'mia', name: 'Mia' }, { id: 'alex', name: 'Alex' }, { id: 'ben', name: 'Ben' }, { id: 'yuki', name: 'Yuki' }],
    collection: 'inactive', epoch: 0, scope: null,
    memory: {
      revision: 4,
      candidates: [
        {
          id: 'tamsui', label: 'Tamsui Old Street', state: 'resolved', sourceIds: ['m1'], choices: [],
          place: { id: 'pl-tamsui', name: 'Tamsui Old Street', coordinates: { lat: 25.1689, lng: 121.4441 }, city: 'New Taipei', address: 'Tamsui' },
          votes: [{ memberId: 'mia', value: 'heart' }, { memberId: 'alex', value: 'check' }], tags: ['Food', 'District'],
          description: 'A narrow lane packed with iron eggs and fish ball soup.',
        },
        { id: 'riverside', label: 'Riverside café', state: 'unresolved', place: null, choices: [], sourceIds: ['m2'], votes: [] },
      ],
      preferences: [],
      sources: [
        {
          id: 'm1', authorId: 'mia', text: 'How about this for Day 2 lunch? https://www.instagram.com/reel/C9x2kQ', at: '2026-11-18T11:14:00Z',
          url: `https://discord.com/channels/${guildId}/${channelId}/600000000000000001`, origin: 'discord',
          sharedPost: { url: 'https://www.instagram.com/reel/C9x2kQ', platform: 'Instagram Reel', author: 'taipei.eats', thumbnailUrl: 'https://img.example.test/t.jpg' },
        },
        { id: 'm2', authorId: 'ben', text: 'This riverside cafe looks lovely. Saving it!', at: '2026-11-17T09:00:00Z', url: null, origin: 'discord' },
      ],
      summaries: [{
        id: 's1', range: { mode: 'from_reply', messageId: 'm1' }, firstAt: '2026-11-18T11:02:00Z', lastAt: '2026-11-18T11:40:00Z', messageCount: 23,
        notes: [
          { id: 'n1', state: 'decided', text: 'Day 2 lunch at Tamsui Old Street', sourceIds: ['m1'] },
          { id: 'n2', state: 'undecided', text: 'Afternoon: Dadaocheng or Fisherman\'s Wharf?', sourceIds: [] },
        ],
        poll: { id: 'poll1', question: 'Day 2 afternoon', options: [
          { id: 'dadaocheng', label: 'Stroll in Dadaocheng', voterIds: ['alex'] }, { id: 'wharf', label: 'Fisherman\'s Wharf', voterIds: [] },
        ] },
      }],
    },
    accepted: null, pending: [], ...overrides,
  }
}

export const places: Place[] = [
  { id: 'pl-dadaocheng', name: 'Danshui Riverside Café', coordinates: { lat: 25.1670, lng: 121.4425 }, city: 'New Taipei', address: 'Danshui' },
  { id: 'pl-riverside', name: 'Dadaocheng Riverside', coordinates: { lat: 25.0565, lng: 121.5085 }, city: 'Taipei' },
]

export function fakeTrips(initial: TripView) {
  let view = structuredClone(initial)
  const members = new Set(initial.members.map(member => member.id))
  const memo = new Map<string, { canonical: string; value: unknown }>()
  const jobs = new Map<string, Job>()
  const proposals = new Map<string, Proposal>()
  const calls: { actor: string; key: string; cmd: Command; source?: Source }[] = []
  let jobCounter = 0
  const hooks = { beforeRun: undefined as undefined | (() => void), places: places, attempts: 0 }

  function access(actor: Actor) {
    if (!members.has(actor.memberId)) throw new TripError(403, 'FORBIDDEN', 'You cannot read this trip.')
  }
  function newJob(): { jobId: string } {
    const id = `job${++jobCounter}`
    jobs.set(id, { id, status: 'running' })
    return { jobId: id }
  }
  const stale = () => new TripError(409, 'STALE_BASE', 'Refresh this trip and review the new version.')

  function apply(cmd: Command, memberId: string): unknown {
    switch (cmd.kind) {
      case 'collect': view.collection = 'active'; view.epoch += 1; view.scope = cmd.scope; return view
      case 'pause': view.collection = 'paused'; return view
      case 'edit_memory': {
        if (cmd.memoryRevision !== view.memory.revision) throw stale()
        const edit = cmd.edit
        const candidate = 'candidateId' in edit ? view.memory.candidates.find(item => item.id === edit.candidateId) : undefined
        if (edit.kind === 'vote') {
          if (!candidate) throw new TripError(404, 'NOT_FOUND', 'Candidate not found.')
          candidate.votes = candidate.votes.filter(vote => vote.memberId !== memberId)
          if (edit.value) candidate.votes.push({ memberId, value: edit.value })
        } else if (edit.kind === 'vote_option') {
          const poll = view.memory.summaries.find(summary => summary.id === edit.summaryId)?.poll
          if (!poll || poll.id !== edit.pollId) throw new TripError(422, 'INVALID_INPUT', 'Unknown poll or option.')
          for (const option of poll.options) {
            option.voterIds = option.voterIds.filter(voter => voter !== memberId)
            if (option.id === edit.optionId) option.voterIds.push(memberId)
          }
        } else if (edit.kind === 'exclude' && candidate) {
          candidate.state = 'excluded'
        } else if (edit.kind === 'resolve' && candidate) {
          const place = hooks.places.find(item => item.id === edit.placeId)
          if (!place) throw new TripError(422, 'INVALID_INPUT', 'Unknown place.')
          candidate.state = 'resolved'
          candidate.place = place
        } else if (edit.kind === 'switch_branch' && candidate?.place) {
          const branch = candidate.alternatives?.find(item => item.id === edit.placeId)
          const place = hooks.places.find(item => item.id === edit.placeId)
          if (!branch || !place) throw new TripError(422, 'INVALID_INPUT', 'That is not one of this place’s other branches.')
          const from = candidate.place
          candidate.corrections = [...(candidate.corrections ?? []), {
            by: memberId, at: '2026-11-19T08:00:00.000Z', from: { id: from.id, name: from.name }, to: { id: place.id, name: place.name },
          }]
          candidate.alternatives = [{ id: from.id, name: from.name }, ...candidate.alternatives!.filter(item => item.id !== branch.id)]
          candidate.place = place
          candidate.label = place.name
        } else {
          throw new TripError(422, 'UNSUPPORTED_COMMAND', 'Not in the fake.')
        }
        view.memory.revision += 1
        return view
      }
      case 'plan': {
        if (cmd.base.planVersion !== (view.accepted?.version ?? 0) || cmd.base.memoryRevision !== view.memory.revision) throw stale()
        return newJob()
      }
      case 'summarize':
      case 'answer': return newJob()
      default: return view
    }
  }

  const port = {
    async forChannel(actor: Actor, id: string) {
      return members.has(actor.memberId) && view.trip.channelId === id ? structuredClone(view.trip) : null
    },
    async view(actor: Actor, id: string) {
      access(actor)
      if (id !== view.trip.id) throw new TripError(404, 'NOT_FOUND', 'No such trip.')
      return structuredClone(view)
    },
    async proposal(actor: Actor, _id: string, proposalId: string) {
      access(actor)
      const proposal = proposals.get(proposalId)
      if (!proposal) throw new TripError(404, 'NOT_FOUND', 'No such proposal.')
      return structuredClone(proposal)
    },
    async job(actor: Actor, _id: string, jobId: string) {
      access(actor)
      const job = jobs.get(jobId)
      if (!job) throw new TripError(404, 'NOT_FOUND', 'No such job.')
      return structuredClone(job)
    },
    async searchPlaces(actor: Actor, _id: string, query: string) {
      access(actor)
      return hooks.places.filter(place => place.name.toLowerCase().includes(query.toLowerCase()))
    },
    async run(actor: Actor, id: string, cmd: Command, key: string, source?: Source) {
      access(actor)
      hooks.attempts += 1
      const before = hooks.beforeRun
      hooks.beforeRun = undefined
      before?.()
      const canonical = JSON.stringify(cmd)
      const slot = `${actor.memberId}:${key}`
      const prior = memo.get(slot)
      if (prior) {
        if (prior.canonical !== canonical) throw new TripError(409, 'KEY_REUSED', 'That key was used for a different request.')
        return structuredClone(prior.value)
      }
      const value = apply(cmd, actor.memberId)
      calls.push({ actor: actor.memberId, key, cmd, ...(source ? { source } : {}) })
      memo.set(slot, { canonical, value: structuredClone(value) })
      void id
      return structuredClone(value)
    },
  }

  return {
    port: port as unknown as CardTrips,
    calls,
    hooks,
    jobs,
    proposals,
    get view() { return view },
    set view(next: TripView) { view = next },
    members,
    finish(jobId: string, job: Omit<Extract<Job, { status: 'succeeded' }>, 'id'> | Omit<Extract<Job, { status: 'failed' }>, 'id'>
      | { status: 'queued' | 'running' | 'cancelled' }) {
      jobs.set(jobId, { id: jobId, ...job } as Job)
    },
    async: (cmd: Command): cmd is AsyncCommand => ['summarize', 'plan', 'answer', 'retry_import'].includes(cmd.kind),
  }
}

export function fakeTransport() {
  const edits: { address: ReviewMessageAddress; message: ReviewMessage }[] = []
  const posts: { address: ReviewMessageAddress; message: ReviewMessage }[] = []
  const replies: { interaction: CardInteraction; address: ReviewMessageAddress; message: ReviewMessage }[] = []
  const updates: { interaction: CardInteraction; message: ReviewMessage }[] = []
  const modals: { interaction: CardInteraction; modal: CardModal }[] = []
  const shown = new Map<string, ReviewMessage>()
  const transport: CardTransport = {
    async editMessage(address, message) {
      edits.push({ address, message })
      shown.set(address.messageId, message)
    },
    async postMessage(channel, message) {
      const address = { channelId: channel, messageId: snowflake() }
      posts.push({ address, message })
      shown.set(address.messageId, message)
      return address
    },
    async replyPrivately(interaction, message) {
      const address = { channelId: interaction.channelId, messageId: snowflake() }
      replies.push({ interaction: interaction as CardInteraction, address, message })
      return address
    },
    async updateReply(interaction, message) {
      updates.push({ interaction: interaction as CardInteraction, message })
    },
    async openModal(interaction, modal) {
      modals.push({ interaction, modal })
    },
  }
  return { transport, edits, posts, replies, updates, modals, shown }
}

export function fakeReview() {
  const registered: unknown[] = []
  const refreshed: ReviewMessageAddress[] = []
  type Bound = { channelId: string; messageId: string; tripId: string; proposalId: string }
  const bound = () => registered as Bound[]
  const review: ReviewCards = {
    register(binding) { registered.push(binding) },
    hasProposalCard: (tripId, proposalId) => bound().some(item => item.tripId === tripId && item.proposalId === proposalId),
    proposalCard(tripId, proposalId) {
      const found = bound().find(item => item.tripId === tripId && item.proposalId === proposalId)
      return found ? { channelId: found.channelId, messageId: found.messageId } : null
    },
    proposalAt(address) {
      const found = bound().find(item => item.messageId === address.messageId && item.channelId === address.channelId)
      return found ? { tripId: found.tripId, proposalId: found.proposalId } : null
    },
    async refresh(_actor, address) {
      refreshed.push(address)
      return { content: '', embeds: [{ title: 'refreshed' }], components: [], allowed_mentions: { parse: [] } }
    },
  }
  return { review, registered, refreshed }
}

export function setupCards(view: TripView = demoView(), options: Partial<CardAdapterOptions> = {}) {
  const trips = fakeTrips(view)
  const sent = fakeTransport()
  const review = fakeReview()
  const cards = createCardAdapter({ trips: trips.port, transport: sent.transport, appOrigin, review: review.review, ...options })
  function click(member: Actor, customId: string, at: ReviewMessageAddress, extra: Partial<CardInteraction> = {}): CardInteraction {
    return { id: snowflake(), channelId: at.channelId, messageId: at.messageId, memberId: member.memberId, customId, guildId, ...extra }
  }
  return { trips, sent, review, cards, click }
}

export function buttons(message: ReviewMessage) {
  return message.components.flatMap(row => row.components)
}

export function labels(message: ReviewMessage) {
  return buttons(message).map(item => [item.label, item.style])
}

export function idOf(message: ReviewMessage, label: string | RegExp): string {
  const found = buttons(message).find(item => typeof label === 'string' ? item.label === label : label.test(item.label))
  if (!found || !('custom_id' in found)) throw new Error(`No command button ${String(label)}`)
  return found.custom_id
}

export function description(message: ReviewMessage): string {
  return message.embeds[0].description ?? ''
}
