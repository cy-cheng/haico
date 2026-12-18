import { requestScope } from '../planner/day-scope.js'
import type { DatabaseSync } from 'node:sqlite'
import type { AsyncCommand, ChatEntry, ChatPage, TripView } from '@waymark/contracts'
import { migrate, type Migration } from '../db/index.js'
import { tripDates } from '../planner/time.js'

// The shared AI chat of a trip. The entry is stored as JSON; its id is the row's per-trip sequence number, so ids only grow and a page is a
// range scan. Entries are written where the server already handles `plan` and `answer` (trip/service.ts when a request is accepted,
// planner/handlers.ts when a job produces its result, http/server.ts when a job ends without one) and are deleted with the trip.
export const chatMigration: Migration = {
  id: 'chat-v1',
  sql: `
    CREATE TABLE chat_entries (
      trip_id TEXT NOT NULL, seq INTEGER NOT NULL, at TEXT NOT NULL,
      payload TEXT NOT NULL CHECK (json_valid(payload)),
      PRIMARY KEY (trip_id, seq)
    ) STRICT;
  `,
}

export type NewChatEntry = ChatEntry extends infer E ? E extends unknown ? Omit<E, 'id' | 'at'> : never : never

// Caps on what is stored, so one chatty trip cannot grow without bound. Text is cut, not refused.
export const maxChatText = 2000
export const maxChatEntries = 2000
const maxOptions = 8
const maxLabel = 200
const maxMessage = 500

const prepared = new WeakSet<DatabaseSync>()
// The module is used from the planner and the trip service as well as the HTTP server, so it makes sure its own table exists.
function ready(db: DatabaseSync): void {
  if (prepared.has(db)) return
  migrate(db, [chatMigration])
  prepared.add(db)
}

const cut = (text: string, max: number) => text.length > max ? text.slice(0, max - 1) + '…' : text

function clean(entry: NewChatEntry): NewChatEntry {
  switch (entry.kind) {
    case 'message': return { ...entry, text: cut(entry.text, maxChatText) }
    case 'pick': return { ...entry, label: cut(entry.label, maxLabel) }
    case 'clarify':
      return { ...entry, question: cut(entry.question, maxChatText),
        ...(entry.options && { options: entry.options.slice(0, maxOptions).map(option => ({ ...option, label: cut(option.label, maxLabel) })) }) }
    case 'answer': return { ...entry, notes: entry.notes.slice(0, maxOptions).map(note => cut(note, maxChatText)) }
    case 'status':
      if (entry.state === 'failed') return { ...entry, error: { code: entry.error.code, message: cut(entry.error.message, maxMessage) } }
      return entry
    default: return entry
  }
}

// Adds an entry to the trip's chat and returns its id, or null when the trip does not exist (a job that ends after the trip was deleted
// must not bring the chat back). Safe inside any transaction.
export function appendChat(db: DatabaseSync, tripId: string, entry: NewChatEntry, now: () => number = Date.now): string | null {
  ready(db)
  const at = new Date(now()).toISOString()
  const next = db.prepare(`INSERT INTO chat_entries (trip_id, seq, at, payload)
    SELECT ?1, COALESCE((SELECT MAX(seq) FROM chat_entries WHERE trip_id = ?1), 0) + 1, ?2, ?3 WHERE EXISTS (SELECT 1 FROM trips WHERE id = ?1)
    RETURNING seq`).get(tripId, at, JSON.stringify(clean(entry)))
  if (!next) return null
  const seq = Number(next.seq)
  if (seq > maxChatEntries) db.prepare('DELETE FROM chat_entries WHERE trip_id = ? AND seq <= ?').run(tripId, seq - maxChatEntries)
  return String(seq)
}

export function latestChat(db: DatabaseSync, tripId: string): number {
  ready(db)
  return Number(db.prepare('SELECT COALESCE(MAX(seq), 0) AS latest FROM chat_entries WHERE trip_id = ?').get(tripId)!.latest)
}

function toEntry(row: Record<string, unknown>): ChatEntry {
  return { id: String(row.seq), at: String(row.at), ...JSON.parse(String(row.payload)) } as ChatEntry
}

// `before` is an entry id (or undefined for the newest). The page is in ascending order.
export function listChat(db: DatabaseSync, tripId: string, options: { before?: number; limit?: number } = {}): ChatPage {
  ready(db)
  const limit = Math.min(100, Math.max(1, options.limit ?? 50))
  const rows = db.prepare(`SELECT seq, at, payload FROM chat_entries WHERE trip_id = ? AND (? IS NULL OR seq < ?) ORDER BY seq DESC LIMIT ?`)
    .all(tripId, options.before ?? null, options.before ?? null, limit + 1)
  return { entries: rows.slice(0, limit).reverse().map(toEntry), hasMore: rows.length > limit, revision: latestChat(db, tripId) }
}

export function deleteChat(db: DatabaseSync, tripId: string): void {
  ready(db)
  db.prepare('DELETE FROM chat_entries WHERE trip_id = ?').run(tripId)
}

// The progress lines the app shows while a planning request runs (`stepsFor` in apps/mobile/App.tsx), worked out from the trip as it is when
// the request is accepted.
export function planSteps(view: TripView, command: Extract<AsyncCommand, { kind: 'plan' }>): string[] {
  const messages = view.memory.sources.length
  const places = view.memory.candidates.filter(candidate => candidate.state === 'resolved').length
  const request = command.request.kind === 'manual' ? null : command.request
  const days = tripDates(view.trip.firstDate, view.trip.lastDate)
  // The day the planner will plan: the request's own, the one its words name, or the one the group asked for in the chat.
  const scope = request ? requestScope(view, request) : undefined
  const index = scope ? days.indexOf(scope.date) : -1
  return [
    `Read ${messages} ${messages === 1 ? 'message' : 'messages'}`, `Match ${places} ${places === 1 ? 'place' : 'places'}`,
    index >= 0 ? `Plan Day ${index + 1}` : request?.kind === 'draft' ? `Build ${days.length}-day plan` : 'Update the plan',
    'Check hours & travel time',
  ]
}
