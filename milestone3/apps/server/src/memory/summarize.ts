import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Outcome, SavedSummary, Source, SummaryRange, TripView } from '@waymark/contracts'
import { readTrip, saveTrip } from '../db/index.js'
import { JobCancelled, JobFailure, type JobContext, type JobHandler } from '../jobs/queue.js'
import { generateValidated } from '../model/repair.js'
import { ProviderError } from '../model/provider.js'
import { TripError } from '../review/service.js'
import { recordProviderAttempts } from '../usage/index.js'
import type { MemoryAdapters } from './adapters.js'
import { compareMessageIds } from './scope.js'
import { summarizeInstruction, summarizeSchema, summarizeValidator } from './extract.js'

export type SummarizePayload = { kind: 'summarize'; range: SummaryRange }

const maxMessages = 150

function slug(label: string, taken: Set<string>): string {
  const base = label.normalize('NFKD').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'option'
  let id = base
  for (let n = 2; taken.has(id); n++) id = base + '-' + n
  taken.add(id)
  return id
}

// The collected messages a range selects. Only collected messages are read: a message is stored only when it was inside the range the
// members authorised at the time, so everything stored was authorised in some epoch. Earlier epochs count too. Pausing and resuming
// "from now on" starts a new epoch whose window begins at the resume, and a summary of "all earlier" messages must still see what
// was collected before the pause (it used to see nothing). Messages posted while collection was paused were never stored, so they stay out.
export function selectSources(db: DatabaseSync, view: TripView, range: SummaryRange, requestedAt: number): Source[] {
  const stored = new Set(db.prepare('SELECT source_id FROM memory_sources WHERE trip_id = ?').all(view.trip.id).map(row => String(row.source_id)))
  const pool = view.memory.sources.filter(source => !source.deleted && stored.has(source.id))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  const anchorTime = range.mode === 'all_earlier' ? null : Date.parse(view.memory.sources.find(source => source.id === range.messageId)?.at ?? '')
  const chosen = pool.filter(source => {
    if (Date.parse(source.at) > requestedAt) return false
    if (range.mode === 'all_earlier') return true
    const order = compareMessageIds(source.id, range.messageId)
    if (order !== null) return order >= 0
    return anchorTime !== null && Number.isFinite(anchorTime) && Date.parse(source.at) >= anchorTime
  })
  return chosen.slice(-maxMessages)
}

const reactionLabels = { heart: 'must go', check: 'want to', minus: 'no opinion', cross: 'skip' } as const

// Added to the summary instruction. Members vote on a place card with Must go, Want to, No opinion or Skip; those votes say what the
// group wants even when the chat messages only say "here is a reel".
export const voteInstruction = [
  'Each collected place is listed as "- Place (from [message IDs]; must go: names; want to: names; no opinion: names; skip: names)".',
  'The "from" IDs are the messages that shared that place (a link or a reel is often the whole message): a note about such a message is a note about that place, so use the place name and its votes in it.',
  'Votes are signals from the group. Must go and want to are support, skip is opposition, no opinion is neutral. Report them by name, for example "Ben and Yuki voted for it (Must go, Want to)", and never write "not confirmed" or "nobody responded" for a place without checking its votes.',
  'When at least two members support a place, nobody skips it and the messages do not object, the group has clearly chosen it: put it in a decided note.',
  'One supporter, or support next to a skip, is not agreement: keep it undecided and say who voted what.',
  'A vote is about the place only. When the chat has not settled the day or time, keep that part undecided and say so, but still mention the votes.',
  'Cite the sharing message for a note about a voted place. Never invent a vote.',
].join(' ')

export const summaryInstruction = summarizeInstruction + ' ' + voteInstruction

// The places collected so far with who reacted how on each card, so the summary can use the votes. Bounded in size. `sourceIds`, when
// given, limits the "from" list to the messages the summary reads, the only IDs a note may cite.
export function placeReactions(view: TripView, sourceIds?: ReadonlySet<string>): string[] {
  const name = (id: string) => [...view.members, ...(view.formerMembers ?? [])].find(member => member.id === id)?.name ?? id
  return view.memory.candidates.filter(candidate => candidate.state !== 'excluded').slice(0, 60).map(candidate => {
    const reactions = (Object.keys(reactionLabels) as (keyof typeof reactionLabels)[]).flatMap(value => {
      const who = candidate.votes.filter(vote => vote.value === value).map(vote => name(vote.memberId))
      return who.length ? [`${reactionLabels[value]}: ${who.join(', ')}`] : []
    })
    const from = candidate.sourceIds.filter(id => !sourceIds || sourceIds.has(id)).slice(0, 4).map(id => `[${id}]`)
    return `- ${candidate.label} (${[...(from.length ? [`from ${from.join(', ')}`] : []), ...(reactions.length ? reactions : ['no reactions yet'])].join('; ')})`
  })
}

export function summarizeHandler(deps: { db: DatabaseSync; adapters: MemoryAdapters }): JobHandler<SummarizePayload> {
  const { db, adapters } = deps
  return {
    maxAttempts: 1, timeoutMs: 180_000,
    validate({ db: tx, tripId }) {
      const view = readTrip(tx, tripId)
      if (view?.collection === 'inactive') throw new TripError(409, 'INVALID_INPUT', 'Turn collection on before asking for a summary.')
    },
    async run(ctx: JobContext<SummarizePayload>): Promise<Outcome> {
      const tripId = ctx.job.tripId
      const view = readTrip(db, tripId)
      if (!view) throw new JobFailure('NOT_FOUND', 'Trip not found.')
      const epoch = view.epoch
      const requestedAt = Number(db.prepare('SELECT created_at FROM job_queue WHERE trip_id = ? AND id = ?').get(tripId, ctx.job.id)?.created_at ?? Date.now())
      const sources = selectSources(db, view, ctx.job.payload.range, requestedAt)
      if (!sources.length) throw new JobFailure('INVALID_INPUT', 'No collected messages fall in this range.')
      const transcripts = new Map(db.prepare('SELECT source_id, transcript FROM memory_sources WHERE trip_id = ? AND transcript IS NOT NULL')
        .all(tripId).map(row => [String(row.source_id), String(row.transcript)]))
      const name = (id: string) => view.members.find(member => member.id === id)?.name ?? id
      const text = [
        'Messages, oldest first:',
        ...sources.map(source => `[${source.id}] ${name(source.authorId)} (${source.at}): ${source.text.slice(0, 800)}${transcripts.has(source.id) ? ' / audio: ' + transcripts.get(source.id)!.slice(0, 800) : ''}`),
        '',
        'Places already collected, with how members reacted on their cards (for context only; cite message IDs, not these):',
        ...placeReactions(view, new Set(sources.map(source => source.id))),
      ].join('\n')
      if (!adapters.model) throw new JobFailure('UNSUPPORTED_COMMAND', 'Summaries are not available on this server.')
      if (!ctx.isCurrent()) throw new JobCancelled()
      let draft
      try {
        draft = (await generateValidated({
          model: adapters.model(recordProviderAttempts(db)(tripId, ctx.job.id)),
          validate: summarizeValidator(sources.map(source => source.id)),
          input: { task: 'summarize', instruction: summaryInstruction, text, jsonSchema: summarizeSchema },
        })).value
      } catch (error) {
        if (error instanceof ProviderError) throw new JobFailure(error.code, 'The AI service could not finish the summary (' + error.reason + '). Try again.')
        throw error
      }
      return ctx.commit(() => {
        const current = readTrip(db, tripId)
        if (!current || current.epoch !== epoch || current.collection === 'inactive') throw new JobCancelled()
        const noteIds = new Set<string>()
        const optionIds = new Set<string>()
        const times = sources.map(source => Date.parse(source.at))
        const summary: SavedSummary = {
          id: randomUUID(), range: ctx.job.payload.range,
          firstAt: new Date(Math.min(...times)).toISOString(), lastAt: new Date(Math.max(...times)).toISOString(),
          messageCount: sources.length,
          notes: draft.notes.map(note => ({ id: slug(note.state + '-' + note.text, noteIds), ...note })),
          poll: draft.poll && {
            id: randomUUID(), question: draft.poll.question,
            options: draft.poll.options.map(label => ({ id: slug(label, optionIds), label, voterIds: [] })),
          },
        }
        // A summary adds context but changes no place or plan input, so it does not move memory.revision.
        current.memory.summaries.push(summary)
        saveTrip(db, current)
        return { kind: 'summary', summaryId: summary.id, sourceIds: [...new Set(draft.notes.flatMap(note => note.sourceIds))] }
      })
    },
  }
}
