import type { ChatEntry as ServerEntry, ChatPage, Itinerary, PlanningOption, Proposal, TripView } from '@waymark/contracts'
import { suggestionsSummary } from '../suggest/suggestions'
import { personLabel, resolvePerson, type People } from '../trip/people'
import type { ChatEntry, ChatWorking, ChoiceOption, Clarification, ProposalCard } from './ChatScreen'

// The shared AI chat of a trip (GET /trips/{t}/chat), kept free of React so tests can run it: merging pages as they arrive, and turning the
// server's entries into what the thread shows. Entries are never changed after they are written; ids are decimal integers that only grow.

/** What the app has read of a trip's chat. `entries` are ascending by id. */
export type SharedChat = { entries: ServerEntry[]; hasMore: boolean; revision: number; loaded: boolean }
export const emptyChat: SharedChat = { entries: [], hasMore: false, revision: 0, loaded: false }

const num = (entry: Pick<ServerEntry, 'id'>) => Number(entry.id)
const byId = (a: ServerEntry, b: ServerEntry) => num(a) - num(b)
export const latestId = (state: Pick<SharedChat, 'entries'>) => state.entries.length ? num(state.entries[state.entries.length - 1]) : 0

function union(a: readonly ServerEntry[], b: readonly ServerEntry[]): ServerEntry[] {
  const seen = new Map<string, ServerEntry>()
  for (const entry of [...a, ...b]) seen.set(entry.id, entry)
  return [...seen.values()].sort(byId)
}

/**
 * A page read without `before` (the newest entries): joins what is already there. When more than a page of entries arrived in between,
 * the old ones no longer connect to the new ones, so the page replaces them and "Load earlier" reaches back through the gap.
 */
export function mergeNewest(state: SharedChat, page: ChatPage): SharedChat {
  const incoming = [...page.entries].sort(byId)
  const gap = state.entries.length > 0 && incoming.length > 0 && page.hasMore && num(incoming[0]) > latestId(state) + 1
  // An empty chat on the server (the trip's entries are gone) empties the thread too.
  // Nothing read yet (or an empty chat that has since filled): the page is all there is, and its `hasMore` is the truth.
  if (!state.loaded || !state.entries.length || gap || (page.revision === 0 && incoming.length === 0)) {
    return { entries: incoming, hasMore: page.hasMore, revision: page.revision, loaded: true }
  }
  return { entries: union(state.entries, incoming), hasMore: state.hasMore, revision: Math.max(state.revision, page.revision), loaded: true }
}

/** A page read with `before`: older entries go in front, and `hasMore` now says whether still older ones exist. */
export function mergeOlder(state: SharedChat, page: ChatPage): SharedChat {
  return { entries: union(state.entries, page.entries), hasMore: page.hasMore, revision: Math.max(state.revision, page.revision), loaded: true }
}

/** The id to ask `before` for the page of older entries, or null when there are none. */
export const earlierCursor = (state: SharedChat): string | null => state.hasMore && state.entries.length ? state.entries[0].id : null

/** Read the newest entries: the first time, and whenever the trip's `chatRevision` is ahead of what has been read. */
export const chatIsBehind = (state: SharedChat, chatRevision: number | undefined): boolean => chatRevision !== undefined && (!state.loaded || chatRevision > Math.max(state.revision, latestId(state)))

/** The newest page, as kept in the offline copy. */
export function chatForCache(state: SharedChat, keep = 50): ChatPage {
  const entries = state.entries.slice(-keep)
  return { entries, hasMore: state.hasMore || entries.length < state.entries.length, revision: state.revision }
}

/** A saved page is only used when its entries still have the shape the thread relies on. */
export function chatFromCache(value: unknown): SharedChat | null {
  if (!value || typeof value !== 'object') return null
  const page = value as Partial<ChatPage>
  if (!Array.isArray(page.entries) || typeof page.hasMore !== 'boolean' || typeof page.revision !== 'number') return null
  const kinds = ['message', 'pick', 'clarify', 'proposal', 'answer', 'suggestions', 'status']
  const valid = page.entries.every((entry) => !!entry && typeof entry.id === 'string' && /^\d+$/.test(entry.id) && typeof entry.at === 'string' && kinds.includes(entry.kind))
  return valid ? { entries: [...page.entries].sort(byId), hasMore: page.hasMore, revision: page.revision, loaded: true } : null
}

// ---------------------------------------------------------------------------------------------------------------
// The viewer's own message, shown at once and dropped when the server's entry for it arrives

export type Echo = { id: string; text: string; /** The newest entry id the app had read when the message was sent. */ after: number }

/** The server cuts a message at 2000 characters (apps/server/src/chat/index.ts). */
export const maxChatText = 2000
const sameText = (typed: string, stored: string) => stored === typed || stored === (typed.length > maxChatText ? typed.slice(0, maxChatText - 1) + '…' : typed)

/** The echoes the server has not answered yet: an echo is done once a message by the viewer with its text, newer than what was read at the time, exists. */
export function pendingEchoes(echoes: readonly Echo[], entries: readonly ServerEntry[], viewerId: string): Echo[] {
  const taken = new Set<string>()
  return echoes.filter((echo) => {
    const match = entries.find((entry) => entry.kind === 'message' && entry.memberId === viewerId && num(entry) > echo.after && !taken.has(entry.id) && sameText(echo.text, entry.text))
    if (match) taken.add(match.id)
    return !match
  })
}

// ---------------------------------------------------------------------------------------------------------------
// The thread

export type ThreadInput = {
  entries: readonly ServerEntry[]
  viewerId: string
  people: People
  /** Proposals read so far, by id. A proposal that is not here (yet) is left out of the thread. */
  proposals: Readonly<Record<string, Proposal | undefined>>
  /** The accepted itinerary a proposal was planned against: the current one for a pending proposal, the base version's for a decided one. */
  /** Proposals that could not be read (gone, or no connection): a short line stands in for their card. */
  unavailable?: ReadonlySet<string>
  before(proposal: Proposal): Itinerary | null
  /** The trip's places, to name the ones a suggest job added. Without it a suggestions entry shows its note only. */
  trip?: Pick<TripView, 'memory'>
  /** The line under an A/B/C option ("2 votes · Mia, Ben", "From Mia"). */
  detail(option: PlanningOption): string | undefined
  /** Jobs another entry already shows (a saved-poll pick the viewer made here): the thread leaves them out. */
  claimed?: ReadonlySet<string>
  echoes?: readonly Echo[]
  /** The picks the viewer has made but the server has not recorded yet, by choice id. */
  picks?: Readonly<Record<string, string>>
}

export const stepsOf = (entry: Extract<ServerEntry, { kind: 'status'; state: 'working' }>): ChatWorking => ({ steps: entry.steps, startedAt: Date.parse(entry.at) || Date.now() })

/** A `working` entry with no later entry of its job is still running. */
function unresolved(entries: readonly ServerEntry[]): Map<string, Extract<ServerEntry, { kind: 'status'; state: 'working' }>> {
  const running = new Map<string, Extract<ServerEntry, { kind: 'status'; state: 'working' }>>()
  for (const entry of entries) {
    if (!('jobId' in entry)) continue
    if (entry.kind === 'status' && entry.state === 'working') running.set(entry.jobId, entry)
    else if (entry.kind === 'clarify' || entry.kind === 'proposal' || entry.kind === 'answer' || entry.kind === 'suggestions' || entry.kind === 'status') running.delete(entry.jobId)
  }
  return running
}

const choiceId = (jobId: string) => `choice-${jobId}`

/** Everything the chat shows for these server entries, oldest first, then the viewer's messages that are still on their way. */
export function buildThread(input: ThreadInput): ChatEntry[] {
  const { entries, viewerId, people, proposals, claimed = new Set<string>() } = input
  const running = unresolved(entries)
  const author = (memberId: string): { role: 'you' | 'member'; author: string; former?: boolean } => {
    if (memberId === viewerId) return { role: 'you', author: 'You' }
    const person = resolvePerson(people, memberId)
    return { role: 'member', author: person.label, ...(person.former && { former: true }) }
  }

  // A clarify with options is one card: the question, the pick(s) that answered it, and the proposal (or progress) of the last pick.
  const consumed = new Set<string>()
  const choices = new Map<string, { picked?: string; pickedBy?: string; mine?: boolean; card?: ProposalCard; running?: ChatWorking }>()
  for (const entry of entries) {
    if (entry.kind !== 'clarify' || !entry.options?.length || claimed.has(entry.jobId)) continue
    const picks = entries.filter((item): item is Extract<ServerEntry, { kind: 'pick' }> => item.kind === 'pick' && item.answers === entry.jobId)
    const last = picks.at(-1)
    for (const pick of picks) {
      consumed.add(pick.id)
      for (const item of entries) if (item.id !== pick.id && 'jobId' in item && item.jobId === pick.jobId && (item.kind === 'status' || item.kind === 'proposal')) consumed.add(item.id)
    }
    let card: ProposalCard | undefined
    if (last) {
      const result = entries.find((item) => item.kind === 'proposal' && item.jobId === last.jobId)
      const proposal = result?.kind === 'proposal' ? proposals[result.proposalId] : undefined
      if (proposal) card = { proposal, before: input.before(proposal), draft: proposal.base.planVersion === 0 }
    }
    const working = last ? running.get(last.jobId) : undefined
    choices.set(entry.jobId, {
      picked: last?.optionId, pickedBy: last && last.memberId !== viewerId ? personLabel(people, last.memberId) : undefined, mine: last?.memberId === viewerId,
      card, running: working && stepsOf(working),
    })
  }

  const thread: ChatEntry[] = []
  for (const entry of entries) {
    if (consumed.has(entry.id)) continue
    switch (entry.kind) {
      case 'message':
        thread.push({ ...author(entry.memberId), text: entry.text, key: `srv-${entry.id}` })
        break
      case 'pick':
        if (claimed.has(entry.jobId)) break
        thread.push({ ...author(entry.memberId), text: `Picked “${entry.label}”`, key: `srv-${entry.id}` })
        break
      case 'clarify': {
        if (claimed.has(entry.jobId)) break
        if (!entry.options?.length) { thread.push({ role: 'waymark', text: entry.question, key: `srv-${entry.id}` }); break }
        const state = choices.get(entry.jobId)
        const context = entries.find((item) => item.kind === 'message' && item.jobId === entry.jobId)
        const id = choiceId(entry.jobId)
        const options: ChoiceOption[] = entry.options.map((option) => ({ id: option.id, label: option.label, detail: input.detail(option) }))
        thread.push({
          kind: 'choice', id, question: entry.question, options, origin: { kind: 'clarify', jobId: entry.jobId },
          context: context?.kind === 'message' ? context.context : undefined,
          // The viewer's own pick not yet in the server's entries is their newest intent, so it shows first.
          picked: input.picks?.[id] ?? state?.picked, pickedBy: input.picks?.[id] ? undefined : state?.pickedBy,
          mine: input.picks?.[id] ? true : state?.mine, card: state?.card, running: state?.running,
        })
        break
      }
      case 'proposal': {
        if (claimed.has(entry.jobId)) break
        const proposal = proposals[entry.proposalId]
        if (proposal) thread.push({ kind: 'proposal', id: `proposal-${entry.proposalId}`, card: { proposal, before: input.before(proposal), draft: proposal.base.planVersion === 0 } })
        else if (input.unavailable?.has(entry.proposalId)) thread.push({ role: 'waymark', text: 'A preview was prepared here, but it cannot be shown right now.', key: `srv-${entry.id}` })
        break
      }
      case 'answer':
        if (claimed.has(entry.jobId)) break
        thread.push({ kind: 'nothing', id: `nothing-${entry.jobId}`, notes: entry.notes, ...(entry.title && { title: entry.title }) })
        break
      case 'suggestions': {
        const summary = suggestionsSummary(entry, input.trip ?? { memory: { candidates: [] } })
        thread.push({ kind: 'suggested', id: `suggested-${entry.jobId}`, title: summary.title, names: summary.names, note: summary.note })
        break
      }
      case 'status':
        if (claimed.has(entry.jobId)) break
        if (entry.state === 'working') {
          if (running.get(entry.jobId)?.id === entry.id) thread.push({ kind: 'running', id: `running-${entry.jobId}`, working: stepsOf(entry) })
        } else if (entry.state === 'failed') {
          thread.push({ role: 'waymark', text: `That request did not finish. ${entry.error.message}`, key: `srv-${entry.id}` })
        } else {
          thread.push({ role: 'waymark', text: 'That request was cancelled.', key: `srv-${entry.id}` })
        }
        break
    }
  }
  for (const echo of pendingEchoes(input.echoes ?? [], entries, viewerId)) thread.push({ role: 'you', author: 'You', text: echo.text, key: `echo-${echo.id}` })
  return thread
}

/**
 * The AI's open question, for the composer ("Reply to AI"): the newest clarify, if nobody has answered it and nothing came after it but
 * progress lines. A reply sent from the composer answers it.
 */
export function openClarification(entries: readonly ServerEntry[]): Clarification | null {
  for (let at = entries.length - 1; at >= 0; at -= 1) {
    const entry = entries[at]
    if (entry.kind === 'status') continue
    if (entry.kind !== 'clarify') return null
    const answered = entries.some((item) => (item.kind === 'message' || item.kind === 'pick') && item.answers === entry.jobId)
    return answered ? null : { jobId: entry.jobId, outcome: { kind: 'clarify', question: entry.question, ...(entry.options && { options: entry.options }) } }
  }
  return null
}

/** The proposal ids a thread refers to, newest last: the proposals to read. */
export const proposalIdsOf = (entries: readonly ServerEntry[]): string[] => entries.flatMap((entry) => entry.kind === 'proposal' ? [entry.proposalId] : [])

/** The job ids a list of local entries already shows (see ThreadInput.claimed). */
export function claimedJobs(local: readonly ChatEntry[]): Set<string> {
  const jobs = new Set<string>()
  for (const entry of local) {
    if (entry.kind !== 'choice') continue
    for (const job of entry.jobIds ?? []) jobs.add(job)
    if (entry.origin.kind === 'clarify') jobs.add(entry.origin.jobId)
  }
  return jobs
}
