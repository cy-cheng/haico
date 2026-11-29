import type { ChatPage, Member, TripInfo, TripView } from '@waymark/contracts'
import { browserStorages, type WebStorages } from './webstore'

// The offline copy: the last trip list and the last TripView of each trip read from the server, kept on the device so a trip stays readable
// without a connection. Plain TypeScript over a small storage interface (files on a phone, localStorage on the web: see cacheStorage.ts),
// so it runs under Node in the tests. Nothing here talks to the network.

/** Named text blobs. Names are short and use only letters, digits, `-` and `_`. */
export type CacheStorage = {
  read(name: string): Promise<string | null>
  write(name: string, text: string): Promise<void>
  remove(name: string): Promise<void>
  /** Removes everything this cache ever wrote. */
  clear(): Promise<void>
}

export type CachedTrips = { member: Member; trips: TripInfo[]; savedAt: number; /** What the server could do last time (the raw /capabilities answer). */ capabilities?: unknown }
export type CachedState = CachedTrips & {
  /** The trip asked for if it is cached, else the most recently saved one. */
  view: TripView | null
  /** When `view` was read from the server. */
  viewSavedAt: number
}

export type OfflineCache = {
  /** Remembers the trip list (and who is signed in). */
  saveList(member: Member, trips: readonly TripInfo[], capabilities?: unknown): Promise<void>
  /** Remembers one trip as the server last sent it. */
  saveView(view: TripView): Promise<void>
  /** The saved list with the saved view of `tripId`, or of the trip saved last. Null when nothing usable is saved. */
  load(tripId?: string): Promise<CachedState | null>
  /** One saved trip, with when it was saved. */
  loadView(tripId: string): Promise<{ view: TripView; savedAt: number } | null>
  /** Remembers the newest page of a trip's shared AI chat, so the conversation can be read without a connection too. */
  saveChat(tripId: string, page: ChatPage): Promise<void>
  /** The saved chat page of a trip, as saved (the caller checks its shape). */
  loadChat(tripId: string): Promise<unknown>
  /** Forgets one trip (left, removed, deleted): its copy, its chat and its place in the saved list. */
  forget(tripId: string): Promise<void>
  /** Forgets everything (sign-out). */
  clear(): Promise<void>
}

type Index = { v: 1; scope: string; member: Member; trips: TripInfo[]; savedAt: number; capabilities?: unknown; views: Record<string, number> }

const indexName = 'index'
/** Trips kept at once. The oldest go first, so the copy cannot grow without bound (web storage allows about 5 MB). */
export const maxCachedTrips = 6
const safeId = (id: string) => id.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 96)
const tripName = (id: string) => `trip-${safeId(id)}`
const chatName = (id: string) => `chat-${safeId(id)}`

const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)

/** A saved trip is only used when it still has the shape the screens rely on; a damaged or older file is dropped, not shown. */
export function looksLikeTripView(value: unknown): value is TripView {
  if (!isRecord(value) || !isRecord(value.trip) || !isRecord(value.memory)) return false
  const { trip, memory } = value
  return typeof trip.id === 'string' && typeof trip.name === 'string' && typeof trip.firstDate === 'string' && typeof trip.lastDate === 'string'
    && typeof trip.timezone === 'string' && Array.isArray(value.members) && Array.isArray(value.pending) && Array.isArray(memory.candidates)
    && Array.isArray(memory.sources) && Array.isArray(memory.summaries) && Array.isArray(memory.preferences)
}

function readIndex(text: string | null, scope: string): Index | null {
  if (!text) return null
  try {
    const value = JSON.parse(text) as unknown
    if (!isRecord(value) || value.v !== 1 || value.scope !== scope || !Array.isArray(value.trips) || !isRecord(value.member) || !isRecord(value.views)) return null
    if (typeof value.savedAt !== 'number' || typeof value.member.id !== 'string') return null
    return value as unknown as Index
  } catch {
    return null
  }
}

/**
 * `scope` names whose copy this is (the server's address): a copy made for another server is never shown. Writes are queued, so the list
 * and a trip saved at the same moment cannot overwrite each other's bookkeeping. A write the storage refuses (full, blocked) is skipped
 * after trying again with the other trips dropped; saving never throws, because it must not break a screen that already has its data.
 */
export function createOfflineCache(storage: CacheStorage, scope: string, now: () => number = Date.now): OfflineCache {
  let queue: Promise<unknown> = Promise.resolve()
  /** The text last written for each trip: the app re-reads the open trip every few seconds, and an unchanged trip is not written again. */
  const written = new Map<string, string>()
  const enqueue = <T,>(work: () => Promise<T>): Promise<T> => {
    const next = queue.then(work, work)
    queue = next.catch(() => undefined)
    return next
  }
  const safely = async (work: () => Promise<void>) => { try { await work() } catch { /* an unsaved copy is not an error */ } }

  async function index(): Promise<Index | null> {
    return readIndex(await storage.read(indexName).catch(() => null), scope)
  }

  async function writeIndex(next: Index) {
    await storage.write(indexName, JSON.stringify(next))
  }

  /** Drops the oldest saved trips beyond `keep`, returning the index without them. */
  async function trim(current: Index, keep: number): Promise<Index> {
    const order = Object.entries(current.views).sort((a, b) => b[1] - a[1])
    const dropped = order.slice(keep)
    if (!dropped.length) return current
    const views = Object.fromEntries(order.slice(0, keep))
    for (const [id] of dropped) { await storage.remove(tripName(id)).catch(() => undefined); await storage.remove(chatName(id)).catch(() => undefined) }
    return { ...current, views }
  }

  return {
    saveList: (member, trips, capabilities) => enqueue(() => safely(async () => {
      const current = await index()
      const next: Index = { v: 1, scope, member, trips: [...trips], savedAt: now(), capabilities: capabilities ?? current?.capabilities, views: current?.views ?? {} }
      // A different person on the same server starts from nothing: their trips are not the previous person's.
      if (current && current.member.id !== member.id) {
        written.clear()
        await storage.clear()
        next.views = {}
      }
      await writeIndex(next)
    })),

    saveView: (view) => enqueue(() => safely(async () => {
      const at = now()
      const name = tripName(view.trip.id)
      const body = JSON.stringify(view)
      const current = await index()
      // Without a list there is no one to show the trip to: the list is saved first, right after sign-in.
      if (!current) return
      let next: Index = { ...current, views: { ...current.views, [view.trip.id]: at } }
      next = await trim(next, maxCachedTrips)
      // Unchanged since the last write (and still on the device): only the time it was confirmed moves, in the small index.
      if (written.get(name) !== body || current.views[view.trip.id] == null) {
        try {
          await storage.write(name, body)
        } catch {
          // Probably full: keep only this trip and try once more.
          next = await trim({ ...next, views: { ...next.views, [view.trip.id]: at } }, 1)
          written.clear()
          await storage.write(name, body)
        }
        written.set(name, body)
      }
      await writeIndex(next)
    })),

    load: (tripId) => enqueue(async () => {
      const current = await index()
      if (!current) return null
      const wanted = tripId && current.views[tripId] != null ? tripId
        : Object.entries(current.views).sort((a, b) => b[1] - a[1])[0]?.[0]
      let view: TripView | null = null
      if (wanted) {
        try {
          const parsed = JSON.parse(await storage.read(tripName(wanted)) ?? 'null') as unknown
          view = looksLikeTripView(parsed) && parsed.trip.id === wanted ? parsed : null
        } catch { view = null }
      }
      return { member: current.member, trips: current.trips, savedAt: current.savedAt, capabilities: current.capabilities, view, viewSavedAt: view && wanted ? current.views[wanted]! : 0 }
    }).catch(() => null),

    loadView: (tripId) => enqueue(async () => {
      const current = await index()
      const savedAt = current?.views[tripId]
      if (!current || savedAt == null) return null
      try {
        const parsed = JSON.parse(await storage.read(tripName(tripId)) ?? 'null') as unknown
        return looksLikeTripView(parsed) && parsed.trip.id === tripId ? { view: parsed, savedAt } : null
      } catch { return null }
    }).catch(() => null),

    saveChat: (tripId, page) => enqueue(() => safely(async () => {
      const current = await index()
      // Only a trip that is itself saved has a chat kept (so trimming and forgetting find it).
      if (!current || current.views[tripId] == null) return
      const body = JSON.stringify(page)
      if (written.get(chatName(tripId)) === body) return
      await storage.write(chatName(tripId), body)
      written.set(chatName(tripId), body)
    })),

    loadChat: (tripId) => enqueue(async () => {
      try { return JSON.parse(await storage.read(chatName(tripId)) ?? 'null') as unknown } catch { return null }
    }).catch(() => null),

    forget: (tripId) => enqueue(() => safely(async () => {
      written.delete(tripName(tripId))
      written.delete(chatName(tripId))
      await storage.remove(tripName(tripId)).catch(() => undefined)
      await storage.remove(chatName(tripId)).catch(() => undefined)
      const current = await index()
      if (!current) return
      const { [tripId]: _gone, ...views } = current.views
      await writeIndex({ ...current, trips: current.trips.filter((trip) => trip.id !== tripId), views })
    })),

    clear: () => enqueue(() => safely(async () => { written.clear(); await storage.clear() })),
  }
}

const webPrefix = 'waymark.cache.'

/** localStorage keys `waymark.cache.<name>`. Reads and writes that the browser refuses throw, which the cache treats as "nothing saved". */
export function webCacheStorage(storages: WebStorages = browserStorages): CacheStorage {
  const store = () => storages.local() ?? (() => { throw new Error('Storage is not available.') })()
  return {
    read: async (name) => { try { return store().getItem(webPrefix + name) } catch { return null } },
    write: async (name, text) => { store().setItem(webPrefix + name, text) },
    remove: async (name) => { try { store().removeItem(webPrefix + name) } catch { /* nothing saved */ } },
    clear: async () => {
      try {
        const local = store()
        const names: string[] = []
        for (let at = 0; at < local.length; at += 1) { const key = local.key(at); if (key?.startsWith(webPrefix)) names.push(key) }
        for (const key of names) local.removeItem(key)
      } catch { /* nothing saved */ }
    },
  }
}

/** A storage that keeps everything in memory: the offline demo and the tests. */
export function memoryCacheStorage(): CacheStorage & { names(): string[] } {
  const files = new Map<string, string>()
  return {
    read: async (name) => files.get(name) ?? null,
    write: async (name, text) => { files.set(name, text) },
    remove: async (name) => { files.delete(name) },
    clear: async () => { files.clear() },
    names: () => [...files.keys()],
  }
}


/**
 * When a copy was made, for "Offline · showing the copy from <time>" and "Updated <time>": the clock time today ("2:32 PM"), the weekday
 * and time within the last week ("Sat 2:32 PM"), else the date. `timeZone` defaults to the device's.
 */
export function syncLabel(at: number, now: number, timeZone?: string): string {
  const options = timeZone ? { timeZone } : {}
  const day = (ms: number) => new Intl.DateTimeFormat('en-CA', { ...options, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms))
  const clock = new Intl.DateTimeFormat('en-US', { ...options, hour: 'numeric', minute: '2-digit' }).format(new Date(at))
  if (day(at) === day(now)) return clock
  const age = now - at
  if (age >= 0 && age < 6 * 86_400_000) return `${new Intl.DateTimeFormat('en-US', { ...options, weekday: 'short' }).format(new Date(at))} ${clock}`
  return `${new Intl.DateTimeFormat('en-US', { ...options, month: 'short', day: 'numeric' }).format(new Date(at))}, ${clock}`
}
