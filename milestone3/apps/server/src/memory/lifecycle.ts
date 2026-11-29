import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { ScopedSource, Source } from '@waymark/contracts'
import { readTrip, saveTrip, transaction } from '../db/index.js'
import { placeholderTag } from '../places/categories.js'
import type { JobQueue } from '../jobs/queue.js'
import type { IngestPayload } from './import.js'
import { currentWindow, inScope } from './scope.js'

type Media = ScopedSource['media']

// What happens to a collected Discord message after it was posted. Both work on the trip's snapshot and on `memory_sources`.

function stopImport(queue: Pick<JobQueue, 'cancel'>, tripId: string, source: Source): void {
  const state = source.importState
  if (state && (state.status === 'queued' || state.status === 'running')) {
    queue.cancel(tripId, state.jobId)
    source.importState = { status: 'cancelled', jobId: state.jobId }
  }
}

/**
 * The messages were deleted in Discord. Their text, link, media and transcript are removed from memory, an import still in flight is
 * cancelled, and they are left out of every later summary. The source itself stays (marked `deleted`) so candidates and the import
 * log still point at something. Nothing a plan could use changes, so `memory.revision` stays. Returns how many were forgotten.
 */
export function forgetSources(db: DatabaseSync, queue: Pick<JobQueue, 'cancel'>, tripId: string, sourceIds: string[]): number {
  return transaction(db, () => {
    const view = readTrip(db, tripId)
    if (!view) return 0
    let forgotten = 0
    for (const id of sourceIds) {
      const source = view.memory.sources.find(item => item.id === id)
      const stored = db.prepare('SELECT 1 FROM memory_sources WHERE trip_id = ? AND source_id = ?').get(tripId, id)
      // Only collected messages: the request sources of Discord commands have no row, and an unknown ID is not ours.
      if (!source || !stored || source.deleted) continue
      stopImport(queue, tripId, source)
      source.text = ''
      source.url = null
      delete source.sharedPost
      source.deleted = true
      db.prepare('DELETE FROM memory_sources WHERE trip_id = ? AND source_id = ?').run(tripId, id)
      forgotten++
    }
    if (forgotten) saveTrip(db, view)
    return forgotten
  })
}

const maxMedia = 8

type StoredMedia = { kind: string; url: string; title?: string; description?: string; siteName?: string }[]

// Which files and links a message has, without what Discord's preview said about them: a preview arriving is not an edit.
const identityOf = (media: StoredMedia) => JSON.stringify(media.map(({ kind, url }) => [kind, url]))
const previewsOf = (media: StoredMedia) => JSON.stringify(media.filter(item => item.kind === 'link').map(item => [item.url, item.title ?? '', item.description ?? '', item.siteName ?? '']))
const hasPreviewText = (media: StoredMedia) => media.some(item => item.title || item.description)

/**
 * A collected message was edited. Returns 'unknown' when memory has never seen it (the caller offers it as a new message).
 * A change that is not to the text or the attachments (a link preview arriving) refreshes the shared-post details and the preview text
 * kept with the links. That text can lead to a place the first import could not find, so the message is imported again when its
 * import ended without a real place (nothing, or only the "Place from ..." placeholder) or is still running; a message that already
 * has its places is left alone. A real edit replaces the text and media and, while the message is still inside the authorised range,
 * imports it again: the old import's links to places are dropped and the new import attaches what it finds. `memory.revision` moves
 * only if that import changes what a plan could use, which it decides itself.
 */
export function updateSource(
  db: DatabaseSync, queue: Pick<JobQueue, 'cancel' | 'enqueue' | 'has'>, tripId: string, incoming: { source: Source; media: Media },
): 'unknown' | 'unchanged' | 'refreshed' | 'reimported' | 'updated' {
  return transaction(db, () => {
    const view = readTrip(db, tripId)
    const existing = view?.memory.sources.find(item => item.id === incoming.source.id)
    const stored = db.prepare('SELECT media FROM memory_sources WHERE trip_id = ? AND source_id = ?').get(tripId, incoming.source.id)
    if (!view || !existing || !stored) return 'unknown'
    if (existing.deleted) return 'unchanged'
    const text = String(incoming.source.text ?? '').slice(0, 4000)
    const incomingMedia = incoming.media.slice(0, maxMedia) as StoredMedia
    const media = JSON.stringify(incomingMedia)
    const storedMedia = JSON.parse(String(stored.media)) as StoredMedia
    const textChanged = existing.text !== text
    const mediaChanged = identityOf(storedMedia) !== identityOf(incomingMedia)
    const post = incoming.source.sharedPost
    const queueImport = (version: string) => {
      const { jobId } = queue.enqueue<IngestPayload>({
        tripId, memberId: existing.authorId, kind: 'ingest', payload: { sourceId: existing.id, epoch: view.epoch }, key: `ingest:${existing.id}:edit:${version}`,
      })
      existing.importState = { status: 'queued', jobId }
    }
    if (!textChanged && !mediaChanged) {
      const postChanged = JSON.stringify(existing.sharedPost ?? null) !== JSON.stringify(post ?? null)
      const gained = hasPreviewText(incomingMedia) && previewsOf(storedMedia) !== previewsOf(incomingMedia)
      if (!postChanged && !gained) return 'unchanged'
      if (postChanged) {
        if (post) existing.sharedPost = post
        else delete existing.sharedPost
      }
      if (gained) {
        db.prepare('UPDATE memory_sources SET media = ? WHERE trip_id = ? AND source_id = ?').run(media, tripId, existing.id)
        const status = existing.importState?.status
        const foundPlace = view.memory.candidates.some(candidate => candidate.sourceIds.includes(existing.id) && !candidate.tags?.includes(placeholderTag))
        const window = currentWindow(db, view)
        // A queued import has not read the message yet and will read the new text; a failed or cancelled one waits for Re-analyze, which
        // reads it too. A running one may have missed the text, and one that "needs details" only for a placeholder has nothing to lose.
        if (!foundPlace && status !== 'queued' && status !== 'failed' && status !== 'cancelled' && window && inScope(view, window, existing) && queue.has('ingest')) {
          stopImport(queue, tripId, existing)
          queueImport(createHash('sha256').update(previewsOf(incomingMedia) + '\u0000' + (existing.importState?.jobId ?? status ?? '')).digest('hex').slice(0, 16))
          saveTrip(db, view)
          return 'reimported'
        }
      }
      saveTrip(db, view)
      return 'refreshed'
    }
    existing.text = text
    if (post) existing.sharedPost = post
    else delete existing.sharedPost
    db.prepare('UPDATE memory_sources SET media = ?, transcript = NULL WHERE trip_id = ? AND source_id = ?').run(media, tripId, existing.id)
    const window = currentWindow(db, view)
    if (!window || !inScope(view, window, existing) || !queue.has('ingest')) {
      saveTrip(db, view)
      return 'updated'
    }
    stopImport(queue, tripId, existing)
    for (const candidate of view.memory.candidates) candidate.sourceIds = candidate.sourceIds.filter(id => id !== existing.id)
    queueImport(createHash('sha256').update(text + '\u0000' + media).digest('hex').slice(0, 16))
    saveTrip(db, view)
    return 'reimported'
  })
}
