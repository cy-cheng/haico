import type { DatabaseSync } from 'node:sqlite'
import type { Actor, JobRef, Place, ScopedSource, Source, TripPort } from '@waymark/contracts'
import { readTrip, saveTrip, transaction } from '../db/index.js'
import type { JobQueue } from '../jobs/queue.js'
import { ProviderError } from '../model/provider.js'
import { memberTrip, TripError } from '../review/service.js'
import { recordProviderAttempts } from '../usage/index.js'
import type { MemoryAdapters } from './adapters.js'
import { forgetSources, updateSource } from './lifecycle.js'
import { ingestHandler, retryHandler, searchSpec, staleImport, tripArea, type IngestPayload, type PlaceRequest, type RetryPayload } from './import.js'
import { currentWindow, inScope, rememberPlaces } from './scope.js'
import { generateValidated } from '../model/repair.js'
import {
  interpretInstruction, interpretSchema, interpretValidator, nearWords, requestText, searchInstruction, searchSchema, searchValidator,
  type Interpretation, type RequestInput,
} from './assist.js'
import { readableMentions } from './mentions.js'
import { summarizeHandler } from './summarize.js'
import { suggestHandler } from './suggest.js'

export { memoryAliasMigration, memoryMigration } from './schema.js'
export { adaptersFromEnv, type MemoryAdapters } from './adapters.js'
export { recordProviderAttempts, tripUsage, usageMigration } from '../usage/index.js'

/**
 * What the gateway tells memory about a message after it was collected. Both are safe to repeat.
 * `onMessageEdited` re-imports a collected message whose text or attachments changed, and offers an unknown one as a new message.
 * `onMessageDeleted` removes the text, link and media of the collected messages among `sourceIds`, and leaves them out of summaries.
 */
export type MessageEvents = {
  onMessageEdited(channelId: string, source: Source, media: ScopedSource['media']): Promise<void>
  onMessageDeleted(channelId: string, sourceIds: string[]): Promise<void>
}

export type IncomingShare = { source: Source; media: ScopedSource['media'] }

/**
 * What the Discord bot asks of memory for a message that mentioned it. `interpret` reads the request (one model call); `requestPlaces`
 * stores the message and queues the import of the places it asked for, whatever the collection range is (the author asked directly).
 */
export type RequestPort = {
  interpret(actor: Actor, tripId: string, input: RequestInput): Promise<Interpretation>
  requestPlaces(actor: Actor, tripId: string, share: IncomingShare, request: PlaceRequest): Promise<JobRef>
}

export type MemoryService = {
  /** Registers `ingest`, `retry_import` and `summarize` on the queue, for the adapters that exist. Call before `queue.start()`. */
  register(): void
  /**
   * The Discord gateway's entry. Stores the message and queues one import job, or returns null when collection is off or
   * paused, the message is outside the authorised range, or this server cannot import (no model or Places adapter).
   * The same message ID again returns the first job.
   */
  ingestMessage(tripId: string, message: IncomingShare): Promise<JobRef | null>
  /** `TripPort.onMessage` and `TripPort.searchPlaces`, for the server to expose next to the other trip methods. */
  port: Pick<TripPort, 'onMessage' | 'searchPlaces'> & MessageEvents & Partial<RequestPort>
  searchPlaces(actor: Actor, tripId: string, query: string): Promise<Place[]>
  readonly canSearch: boolean
}

const maxMedia = 8

function cleanSource(source: Source): Source {
  return {
    id: String(source.id).slice(0, 64), authorId: String(source.authorId).slice(0, 64), text: String(source.text ?? '').slice(0, 4000),
    url: source.url ?? null, at: source.at, origin: 'discord',
    ...(source.sharedPost && { sharedPost: source.sharedPost }),
  }
}

export function createMemoryService({ db, queue, adapters, importTimeoutMs }: {
  db: DatabaseSync; queue: JobQueue; adapters: MemoryAdapters; importTimeoutMs?: number
}): MemoryService {
  const canImport = Boolean(adapters.model && adapters.places)

  function assertRetryable({ db: tx, tripId, payload }: { db: DatabaseSync; tripId: string; payload: RetryPayload }): void {
    const view = readTrip(tx, tripId)
    const source = view?.memory.sources.find(item => item.id === payload.sourceId)
    if (!view || !source) throw new TripError(404, 'NOT_FOUND', 'Source not found.')
    const refuse = (message: string): never => { throw new TripError(409, 'IMPORT_NOT_RETRYABLE', message) }
    if (source.deleted) refuse('This message was deleted in Discord.')
    const window = currentWindow(tx, view)
    if (!window) refuse('Collection is not on, so nothing can be re-analyzed.')
    const stored = tx.prepare('SELECT 1 FROM memory_sources WHERE trip_id = ? AND source_id = ?').get(tripId, source.id)
    if (!stored || !inScope(view, window!, source)) refuse('This message is outside the range being collected.')
    const status = source.importState?.status
    // An import left "running" by a crash that nothing finished is retryable too.
    if (status !== 'failed' && status !== 'cancelled' && !staleImport(tx, tripId, source.importState)) refuse('This message was already imported or is being imported.')
    const running = tx.prepare(`SELECT 1 FROM job_queue WHERE trip_id = ? AND kind = 'retry_import' AND status IN ('queued', 'running')
      AND json_extract(payload, '$.sourceId') = ?`).get(tripId, source.id)
    if (running) refuse('This message is already being re-analyzed.')
  }

  async function ingestMessage(tripId: string, { source: incoming, media }: IncomingShare): Promise<JobRef | null> {
    if (!canImport || !queue.has('ingest')) return null
    const source = cleanSource(incoming)
    if (!source.id || !source.authorId || !Number.isFinite(Date.parse(source.at))) return null
    return transaction(db, () => {
      const view = readTrip(db, tripId)
      // An archived trip no longer collects. Its channel is released, so no message normally reaches here; this is the second lock.
      if (!view || view.trip.archived) return null
      const earlier = view.memory.sources.find(item => item.id === source.id)
      if (earlier) return earlier.importState ? { jobId: earlier.importState.jobId } : null
      const window = currentWindow(db, view)
      if (!window || !inScope(view, window, source)) return null
      const { jobId } = queue.enqueue<IngestPayload>({
        tripId, memberId: source.authorId, kind: 'ingest', payload: { sourceId: source.id, epoch: view.epoch }, key: 'ingest:' + source.id,
      })
      view.memory.sources.push({ ...source, importState: { status: 'queued', jobId } })
      saveTrip(db, view)
      db.prepare('INSERT INTO memory_sources (trip_id, source_id, epoch, media) VALUES (?, ?, ?, ?)')
        .run(tripId, source.id, view.epoch, JSON.stringify(media.slice(0, maxMedia)))
      return { jobId }
    })
  }

  /**
   * Add place. A plain name is searched around the trip's area. A search that says where ("Starbucks near Taipei 101", "台北101附近的
   * 星巴克") is read by the model into the place and its landmark, and the place is searched around that landmark, closest first, so the
   * right branch of a chain comes first.
   */
  async function searchPlaces(actor: Actor, tripId: string, query: string): Promise<Place[]> {
    const view = memberTrip(db, tripId, actor.memberId)
    if (!adapters.places) throw new TripError(422, 'UNSUPPORTED_COMMAND', 'Place search is not available on this server.')
    const text = query.trim()
    if (text.length > 200) throw new TripError(422, 'INVALID_INPUT', 'Search for something shorter.')
    if (!text) return []
    const observe = recordProviderAttempts(db)(tripId, null)
    try {
      const places = adapters.places(observe)
      let spec = { label: text, city: null, near: null, note: null } as { label: string; city: string | null; near: string | null; note: null }
      if (adapters.model && nearWords.test(text)) {
        spec = await generateValidated({
          model: adapters.model(observe), validate: searchValidator(),
          input: { task: 'interpret', instruction: searchInstruction, jsonSchema: searchSchema, text },
        }).then(result => ({ ...result.value, note: null })).catch(() => spec)
      }
      const { options } = await searchSpec(places, tripId, spec, tripArea(view))
      rememberPlaces(db, tripId, options)
      return options
    } catch (error) {
      if (error instanceof ProviderError) throw new TripError(502, 'UPSTREAM_UNAVAILABLE', 'The map service could not answer. Try again.')
      throw error
    }
  }

  async function interpret(actor: Actor, tripId: string, input: RequestInput): Promise<Interpretation> {
    const view = memberTrip(db, tripId, actor.memberId)
    if (!adapters.model) throw new TripError(422, 'UNSUPPORTED_COMMAND', 'Reading requests is not available on this server.')
    try {
      return (await generateValidated({
        model: adapters.model(recordProviderAttempts(db)(tripId, null)),
        validate: interpretValidator(view.memory.candidates, input),
        input: { task: 'interpret', instruction: interpretInstruction, jsonSchema: interpretSchema, text: requestText(view, input) },
      })).value
    } catch (error) {
      if (error instanceof ProviderError) throw new TripError(502, 'UPSTREAM_UNAVAILABLE', 'The AI service could not read that. Try again.')
      throw error
    }
  }

  async function requestPlaces(actor: Actor, tripId: string, { source: incoming, media }: IncomingShare, request: PlaceRequest): Promise<JobRef> {
    memberTrip(db, tripId, actor.memberId)
    if (!canImport || !queue.has('ingest')) throw new TripError(422, 'UNSUPPORTED_COMMAND', 'Saving places is not available on this server.')
    const source = cleanSource({ ...incoming, authorId: actor.memberId })
    if (!source.id || !Number.isFinite(Date.parse(source.at))) throw new TripError(422, 'INVALID_INPUT', 'That message cannot be read.')
    return transaction(db, () => {
      const view = readTrip(db, tripId)
      if (!view) throw new TripError(404, 'NOT_FOUND', 'Trip not found.')
      if (view.trip.archived) throw new TripError(409, 'TRIP_ARCHIVED', 'This trip is archived.')
      const earlier = view.memory.sources.find(item => item.id === source.id)
      if (earlier?.importState) return { jobId: earlier.importState.jobId }
      const { jobId } = queue.enqueue<IngestPayload>({
        tripId, memberId: actor.memberId, kind: 'ingest', payload: { sourceId: source.id, epoch: view.epoch, request }, key: 'request:' + source.id,
      })
      // What is kept (and shown as the original post) has no mention markup: the bot's own mention is dropped, a member's becomes @name.
      view.memory.sources.push({ ...source, text: readableMentions(source.text, view.members), importState: { status: 'queued', jobId } })
      saveTrip(db, view)
      db.prepare('INSERT INTO memory_sources (trip_id, source_id, epoch, media) VALUES (?, ?, ?, ?)')
        .run(tripId, source.id, view.epoch, JSON.stringify(media.slice(0, maxMedia)))
      return { jobId }
    })
  }

  async function onMessage(channelId: string, source: Source, media: ScopedSource['media']): Promise<JobRef | null> {
    const row = db.prepare('SELECT id FROM trips WHERE channel_id = ?').get(channelId)
    return row ? ingestMessage(String(row.id), { source, media }) : null
  }

  const tripOf = (channelId: string) => {
    const row = db.prepare('SELECT id FROM trips WHERE channel_id = ?').get(channelId)
    return row ? String(row.id) : null
  }

  async function onMessageEdited(channelId: string, source: Source, media: ScopedSource['media']): Promise<void> {
    const tripId = tripOf(channelId)
    if (!tripId) return
    const clean = cleanSource(source)
    if (updateSource(db, queue, tripId, { source: clean, media }) === 'unknown') await ingestMessage(tripId, { source, media })
  }

  async function onMessageDeleted(channelId: string, sourceIds: string[]): Promise<void> {
    const tripId = tripOf(channelId)
    if (tripId) forgetSources(db, queue, tripId, sourceIds)
  }

  return {
    register() {
      const deps = { db, queue, adapters, timeoutMs: importTimeoutMs }
      if (canImport) {
        queue.register('ingest', ingestHandler(deps))
        queue.register('retry_import', retryHandler(deps, assertRetryable))
      }
      if (adapters.model) queue.register('summarize', summarizeHandler(deps))
      // Suggestions search the web with the planning model and keep only places Google Maps knows.
      if (adapters.model && adapters.places) queue.register('suggest', suggestHandler(deps))
    },
    ingestMessage,
    searchPlaces,
    port: {
      onMessage, searchPlaces, onMessageEdited, onMessageDeleted,
      ...(adapters.model && { interpret }), ...(canImport && { requestPlaces }),
    },
    canSearch: Boolean(adapters.places),
  }
}
