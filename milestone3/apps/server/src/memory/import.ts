import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ApiError, Candidate, ImportState, Outcome, Place, ScopedSource, Source, TripView } from '@waymark/contracts'
import { readTrip, saveTrip, transaction } from '../db/index.js'
import { JobCancelled, JobFailure, type JobContext, type JobHandler, type JobRecord } from '../jobs/queue.js'
import { generateValidated } from '../model/repair.js'
import { ProviderError } from '../model/provider.js'
import { closeOutdatedProposals, TripError } from '../review/service.js'
import { recordProviderAttempts } from '../usage/index.js'
import type { MemoryAdapters } from './adapters.js'
import type { JobCanceller } from './collect.js'
import { settleImports } from './edit.js'
import {
  extractInstruction, extractSchema, extractValidator, groundInstruction, groundSchema, groundValidator, type Mention,
} from './extract.js'
import { placeholderTag, tagFromPlace } from '../places/categories.js'
import { currentWindow, inScope, rememberPlaces } from './scope.js'

export type IngestPayload = { sourceId: string; epoch: number }
export type RetryPayload = { kind: 'retry_import'; sourceId: string }

type Media = ScopedSource['media']
type Job = JobContext<unknown, Record<string, unknown>>

// What grounding decided for one mention.
type Grounded =
  | { kind: 'known'; label: string; candidateId: string }
  | { kind: 'place'; label: string; place: Place }
  | { kind: 'unresolved'; label: string; choices: Place[] }
  | { kind: 'placeholder'; label: string }

class StaleEpoch extends Error {}

const urlPattern = /https?:\/\/\S+/g

export function normalizeName(value: string | undefined | null): string {
  return (value ?? '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
}

const sameName = (candidate: Candidate, label: string) => {
  const wanted = normalizeName(label)
  return Boolean(wanted) && (normalizeName(candidate.label) === wanted || normalizeName(candidate.place?.name) === wanted)
}

function failureReason(error: unknown): string {
  if (error instanceof ProviderError) {
    if (error.code === 'MEDIA_UNAVAILABLE') {
      return error.reason === 'no_speech' ? 'The audio had no speech to transcribe.'
        : error.reason === 'unsupported_audio' ? 'The audio format is not supported.' : 'The audio could not be read.'
    }
    const service = error.provider === 'google_places' ? 'The map service' : error.provider === 'whisper' ? 'The transcription service' : 'The AI service'
    return `${service} could not finish (${error.reason}${error.httpStatus ? ' ' + error.httpStatus : ''}). Try again.`
  }
  return error instanceof JobFailure ? error.message : 'Something went wrong while reading this post.'
}

function updateImportState(db: DatabaseSync, tripId: string, sourceId: string, jobId: string,
  from: ImportState['status'][], next: ImportState | null): boolean {
  return transaction(db, () => {
    const view = readTrip(db, tripId)
    const source = view?.memory.sources.find(item => item.id === sourceId)
    if (!view || !source) return false
    const current = source.importState
    if (!current || current.jobId !== jobId || !from.includes(current.status)) return false
    if (next) source.importState = next
    else delete source.importState
    saveTrip(db, view)
    return true
  })
}

// A source marked queued or running whose job is gone or finished: the server died, restarted or timed the job out without
// the import ever writing its end state. Nothing will move it on, so Re-analyze may take it over.
export function staleImport(db: DatabaseSync, tripId: string, state: ImportState | undefined, exceptJobId?: string): boolean {
  if (!state || (state.status !== 'queued' && state.status !== 'running')) return false
  return !db.prepare(`SELECT 1 FROM job_queue WHERE trip_id = ? AND id = ? AND id IS NOT ? AND status IN ('queued', 'running')`)
    .get(tripId, state.jobId, exceptJobId ?? null)
}

type Claimed = { source: Source; media: Media; transcript: string | null; epoch: number; view: TripView }

// Marks the import running and loads what it needs. Fails (without touching memory) when the source can no longer be imported.
function claim(db: DatabaseSync, ctx: Job, sourceId: string, expectedEpoch: number | null, retry: boolean): Claimed {
  return transaction(db, () => {
    const view = readTrip(db, ctx.job.tripId)
    if (!view) throw new JobFailure('NOT_FOUND', 'Trip not found.')
    if (!ctx.isCurrent()) throw new JobCancelled()
    const source = view.memory.sources.find(item => item.id === sourceId)
    const stored = db.prepare('SELECT media, transcript FROM memory_sources WHERE trip_id = ? AND source_id = ?').get(view.trip.id, sourceId)
    if (!source || !stored) throw new JobFailure('IMPORT_NOT_RETRYABLE', 'This message is not part of the collected sources.')
    const window = currentWindow(db, view)
    if (!window || (expectedEpoch !== null && view.epoch !== expectedEpoch)) throw new StaleEpoch()
    if (!inScope(view, window, source)) throw new JobFailure('IMPORT_NOT_RETRYABLE', 'This message is outside the range being collected.')
    const state = source.importState
    if (retry ? !state || !(['failed', 'cancelled'].includes(state.status) || staleImport(db, view.trip.id, state, ctx.job.id)) : state?.jobId !== ctx.job.id) {
      throw new JobFailure('IMPORT_NOT_RETRYABLE', 'This import has already finished.')
    }
    source.importState = { status: 'running', jobId: ctx.job.id }
    saveTrip(db, view)
    return { source, media: JSON.parse(String(stored.media)) as Media, transcript: stored.transcript === null ? null : String(stored.transcript), epoch: view.epoch, view }
  })
}

function linkOnly(source: Source): boolean {
  return Boolean(source.sharedPost) && !source.text.replace(urlPattern, '').trim()
}

async function transcribe(deps: ImportDeps, ctx: Job, claimed: Claimed, observe: ReturnType<ReturnType<typeof recordProviderAttempts>>): Promise<{ text: string | null; problem: ProviderError | Error | null }> {
  if (claimed.transcript) return { text: claimed.transcript, problem: null }
  const audio = claimed.media.filter(item => item.kind === 'audio')
  if (!audio.length) return { text: null, problem: null }
  const transcription = deps.adapters.transcription?.(observe)
  if (!transcription || !deps.adapters.media) return { text: null, problem: new Error('Audio transcription is not set up on this server.') }
  const parts: string[] = []
  let problem: ProviderError | Error | null = null
  for (const item of audio.slice(0, 2)) {
    if (!ctx.isCurrent()) throw new JobCancelled()
    try {
      const bytes = await deps.adapters.media(item.url, ctx.signal)
      parts.push((await transcription.transcribe({ sourceId: claimed.source.id, audio: bytes })).text)
    } catch (error) {
      if (error instanceof ProviderError && error.code === 'UPSTREAM_UNAVAILABLE') throw error
      problem = error instanceof Error ? error : new Error('The audio could not be read.')
    }
  }
  const text = parts.join('\n').trim()
  if (text) {
    cacheTranscript(deps.db, ctx, claimed.source.id, text)
    return { text, problem: null }
  }
  return { text: null, problem }
}

function cacheTranscript(db: DatabaseSync, ctx: Job, sourceId: string, text: string): void {
  if (ctx.isCurrent()) db.prepare('UPDATE memory_sources SET transcript = ? WHERE trip_id = ? AND source_id = ?').run(text, ctx.job.tripId, sourceId)
}

function messageText(source: Source, transcript: string | null): string {
  return [
    `Message ID: ${source.id}`, `Posted: ${source.at}`,
    `Text: ${source.text.trim() || '(no text)'}`,
    ...(source.sharedPost ? [`Shared ${source.sharedPost.platform}: ${source.sharedPost.url}${source.sharedPost.author ? ' by ' + source.sharedPost.author : ''}`] : []),
    ...(transcript ? [`Audio transcript: ${transcript}`] : []),
  ].join('\n')
}

export type ImportDeps = {
  db: DatabaseSync; queue: JobCanceller & { cancel(tripId: string, jobId: string): boolean }; adapters: MemoryAdapters
  // Milliseconds before one import is abandoned. Default 180 000.
  timeoutMs?: number
}

async function ground(deps: ImportDeps, ctx: Job, claimed: Claimed, mentions: Mention[],
  observe: ReturnType<ReturnType<typeof recordProviderAttempts>>): Promise<Grounded[]> {
  const model = deps.adapters.model!(observe)
  const places = deps.adapters.places!(observe)
  const result: Grounded[] = []
  for (const mention of mentions) {
    if (!ctx.isCurrent()) throw new JobCancelled()
    const known = claimed.view.memory.candidates.find(candidate => candidate.state !== 'unresolved' && sameName(candidate, mention.label))
    if (known) {
      result.push({ kind: 'known', label: mention.label, candidateId: known.id })
      continue
    }
    const found = await places.searchPlaces(ctx.job.tripId, mention.city ? `${mention.label}, ${mention.city}` : mention.label)
    const options = found.slice(0, 5)
    rememberPlaces(deps.db, ctx.job.tripId, options)
    if (!options.length) {
      result.push({ kind: 'unresolved', label: mention.label, choices: [] })
      continue
    }
    // Several results with the very name that was mentioned cannot be told apart from the message alone.
    const sameNamed = options.filter(place => normalizeName(place.name) === normalizeName(mention.label))
    if (sameNamed.length > 1) {
      result.push({ kind: 'unresolved', label: mention.label, choices: options })
      continue
    }
    const { value: picked } = await generateValidated({
      model, validate: groundValidator(options),
      input: {
        task: 'ground', instruction: groundInstruction, jsonSchema: groundSchema,
        text: JSON.stringify({
          mention: { label: mention.label, city: mention.city },
          message: claimed.source.text.slice(0, 1000),
          results: options.map(place => ({ placeId: place.id, name: place.name, address: place.address ?? null, city: place.city ?? null })),
        }),
      },
    })
    const place = options.find(item => item.id === picked)
    result.push(place ? { kind: 'place', label: mention.label, place } : { kind: 'unresolved', label: mention.label, choices: options })
  }
  return result
}

// Merges the grounded mentions into the snapshot. Returns whether anything a plan could use changed.
function merge(view: TripView, source: Source, grounded: Grounded[]): { planning: boolean; linked: Candidate[] } {
  const candidates = view.memory.candidates
  const linked: Candidate[] = []
  let planning = false
  const attach = (candidate: Candidate) => {
    if (!candidate.sourceIds.includes(source.id)) candidate.sourceIds.push(source.id)
    if (!linked.includes(candidate)) linked.push(candidate)
  }
  const create = (label: string, place: Place | null, choices: Place[], tags?: string[]): Candidate => {
    const candidate: Candidate = {
      id: randomUUID(), label, state: place ? 'resolved' : 'unresolved', place, choices, sourceIds: [], votes: [], ...(tags && { tags }),
    }
    tagFromPlace(candidate, place)
    candidates.push(candidate)
    planning = true
    return candidate
  }
  for (const item of grounded) {
    if (item.kind === 'known') {
      const target = candidates.find(candidate => candidate.id === item.candidateId)
      if (target) {
        attach(target)
        continue
      }
    }
    if (item.kind === 'placeholder') {
      attach(candidates.find(candidate => candidate.tags?.includes(placeholderTag) && candidate.sourceIds.includes(source.id))
        ?? create(item.label, null, [], [placeholderTag]))
      continue
    }
    if (item.kind === 'place') {
      // A candidate a member already fixed by hand wins over a different automatic pick for the same name.
      const target = candidates.find(candidate => candidate.place?.id === item.place.id)
        ?? candidates.find(candidate => sameName(candidate, item.label) && !candidate.tags?.includes(placeholderTag))
      if (!target) {
        attach(create(item.place.name, item.place, []))
      } else {
        if (target.state === 'unresolved') {
          target.state = 'resolved'
          target.place = item.place
          target.choices = []
          tagFromPlace(target, item.place)
          planning = true
        }
        attach(target)
      }
      continue
    }
    const choices = item.kind === 'unresolved' ? item.choices : []
    const target = candidates.find(candidate => sameName(candidate, item.label) && !candidate.tags?.includes(placeholderTag))
    if (!target) {
      attach(create(item.label, null, choices))
      continue
    }
    if (target.state === 'unresolved') {
      const fresh = choices.filter(place => !target.choices.some(existing => existing.id === place.id))
      if (fresh.length) {
        target.choices.push(...fresh)
        planning = true
      }
    }
    attach(target)
  }
  return { planning, linked }
}

function finish(db: DatabaseSync, ctx: Job, claimed: Claimed, grounded: Grounded[]): Outcome {
  const view = readTrip(db, ctx.job.tripId)
  const window = view && currentWindow(db, view)
  if (!view || !window || view.epoch !== claimed.epoch) throw new StaleEpoch()
  const source = view.memory.sources.find(item => item.id === claimed.source.id)
  if (!source) throw new JobFailure('IMPORT_NOT_RETRYABLE', 'This message is no longer in memory.')
  const { planning, linked } = merge(view, source, grounded)
  const wasShare = Boolean(source.sharedPost) || claimed.media.length > 0
  if (linked.some(candidate => candidate.state === 'unresolved')) source.importState = { status: 'needs_details', jobId: ctx.job.id }
  else if (!linked.length && !wasShare) delete source.importState
  else source.importState = { status: 'imported', jobId: ctx.job.id }
  settleImports(view)
  if (planning) {
    view.memory.revision += 1
    closeOutdatedProposals(db, view)
  }
  saveTrip(db, view)
  return { kind: 'memory', revision: view.memory.revision }
}

export async function runImport(deps: ImportDeps, ctx: Job, sourceId: string, expectedEpoch: number | null, retry: boolean): Promise<Outcome> {
  const { db } = deps
  const tripId = ctx.job.tripId
  const observe = recordProviderAttempts(db)(tripId, ctx.job.id)
  let claimed: Claimed
  try {
    claimed = claim(db, ctx, sourceId, expectedEpoch, retry)
  } catch (error) {
    if (error instanceof StaleEpoch) return discard(deps, ctx, sourceId)
    if (error instanceof JobFailure) {
      updateImportState(db, tripId, sourceId, ctx.job.id, ['queued', 'running'], { status: 'failed', jobId: ctx.job.id, reason: error.message })
    }
    throw error
  }
  try {
    const audio = await transcribe(deps, ctx, claimed, observe)
    const text = messageText(claimed.source, audio.text)
    const images = claimed.media.filter(item => item.kind === 'image').slice(0, 3).map(item => item.url)
    const words = claimed.source.text.replace(urlPattern, '').trim()
    let grounded: Grounded[] = []
    // A bare link, or a message too short to name anything, is not worth a model call.
    if (words.length >= 3 || audio.text || images.length) {
      if (!ctx.isCurrent()) throw new JobCancelled()
      const { value: mentions } = await generateValidated({
        model: deps.adapters.model!(observe), validate: extractValidator([claimed.source.id]),
        input: { task: 'extract', instruction: extractInstruction, jsonSchema: extractSchema, text, ...(images.length && { images }) },
      })
      grounded = await ground(deps, ctx, claimed, mentions, observe)
    } else if (audio.problem && !claimed.source.sharedPost) {
      throw audio.problem
    }
    if (!grounded.length && claimed.source.sharedPost) {
      grounded = [{ kind: 'placeholder', label: 'Place from ' + claimed.source.sharedPost.platform }]
    }
    if (!ctx.isCurrent()) throw new JobCancelled()
    return ctx.commit(() => finish(db, ctx, claimed, grounded))
  } catch (error) {
    if (error instanceof JobCancelled) throw error
    if (error instanceof StaleEpoch) return discard(deps, ctx, sourceId)
    const reason = failureReason(error)
    updateImportState(db, tripId, sourceId, ctx.job.id, ['running'], { status: 'failed', jobId: ctx.job.id, reason })
    if (error instanceof ProviderError) throw new JobFailure(error.code, reason, { retryable: false })
    if (error instanceof JobFailure || error instanceof TripError) throw error
    if (error instanceof Error && error.message === 'Audio transcription is not set up on this server.') {
      throw new JobFailure('MEDIA_UNAVAILABLE', reason)
    }
    throw error
  }
}

// The epoch moved on or collection stopped: this answer must never be written. The job and the source end up cancelled.
function discard(deps: ImportDeps, ctx: Job, sourceId: string): never {
  deps.queue.cancel(ctx.job.tripId, ctx.job.id)
  updateImportState(deps.db, ctx.job.tripId, sourceId, ctx.job.id, ['queued', 'running'], { status: 'cancelled', jobId: ctx.job.id })
  throw new JobCancelled()
}

// The queue gave up on an import (timeout, restart, or an error that skipped the handler's own bookkeeping): the source must not
// stay "running", or Re-analyze would be refused for good.
function abandonImport({ db, job, error }: { db: DatabaseSync; job: JobRecord; error: ApiError['error'] }): void {
  const sourceId = (job.payload as { sourceId?: unknown } | null)?.sourceId
  if (typeof sourceId !== 'string') return
  const reason = error.code === 'UPSTREAM_UNAVAILABLE' && /timed out/.test(error.message) ? 'Reading this message took too long. Try again.'
    : error.code === 'INTERNAL' && /restarted/.test(error.message) ? 'The server restarted while this message was being read. Try again.'
    : error.message
  updateImportState(db, job.tripId, sourceId, job.id, ['queued', 'running'], { status: 'failed', jobId: job.id, reason })
}

export function ingestHandler(deps: ImportDeps): JobHandler<IngestPayload> {
  return {
    maxAttempts: 1, timeoutMs: deps.timeoutMs ?? 180_000, onAbandoned: abandonImport,
    run: ctx => runImport(deps, ctx, ctx.job.payload.sourceId, ctx.job.payload.epoch, false),
  }
}

export function retryHandler(deps: ImportDeps, validate: NonNullable<JobHandler<RetryPayload>['validate']>): JobHandler<RetryPayload> {
  return {
    maxAttempts: 1, timeoutMs: deps.timeoutMs ?? 180_000, validate, onAbandoned: abandonImport,
    run: ctx => runImport(deps, ctx, ctx.job.payload.sourceId, null, true),
  }
}
