import type {
  AcceptedPlan, ApiError, AsyncCommand, ChannelInfo, ChatPage, Command, ExitCommand, Id, Job, JobRef, Me, Member, Mode, NewTrip, Place,
  Proposal, RouteOption, SyncCommand, TripExit, TripInfo, TripView, VersionSummary,
} from '@waymark/contracts'

// What the server can do. The server builds this from the keys it has (GET /api/v1/capabilities); the app turns the matching
// features on or off. Keep the field names in step with apps/server/src/http/capabilities.ts.
export type Capabilities = {
  planner: boolean
  routes: boolean
  placeSearch: boolean
  imports: boolean
  summaries: boolean
  /** The `suggest` command: Waymark searches the web for places and adds them to the shortlist as suggestions. */
  suggestions: boolean
  transcription: boolean
  discordBot: boolean
  discordLogin: boolean
}

const names: readonly (keyof Capabilities)[] = ['planner', 'routes', 'placeSearch', 'imports', 'summaries', 'suggestions', 'transcription', 'discordBot', 'discordLogin']

/** The offline demo can do everything: its client replays sample data. */
export const allCapabilities: Capabilities = Object.fromEntries(names.map((name) => [name, true])) as Capabilities
/** Used for an older server without the endpoint, or when it cannot be read: keep only what needs no provider. */
export const noCapabilities: Capabilities = Object.fromEntries(names.map((name) => [name, false])) as Capabilities

/** Only an explicit `true` turns a feature on, so a missing or odd field never enables something the server lacks. */
export function parseCapabilities(value: unknown): Capabilities {
  const input = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  return Object.fromEntries(names.map((name) => [name, input[name] === true])) as Capabilities
}

export interface WaymarkClient {
  /** What the server can do. Needs no session. An older server without the endpoint reports nothing as available. */
  capabilities(): Promise<Capabilities>
  /** The signed-in member. `expiresAt` (when the session ends if unused) comes from a real server; the offline demo has none. */
  me(): Promise<Member & { expiresAt?: string }>
  trips(): Promise<TripInfo[]>
  create(trip: NewTrip, key: string): Promise<TripInfo>
  /** `invite` is the trip's current invite token; a member who is already in needs none. */
  join(tripId: Id, key: string, invite?: string): Promise<TripView>
  view(tripId: Id): Promise<TripView>
  proposal(tripId: Id, proposalId: Id): Promise<Proposal>
  job(tripId: Id, jobId: Id): Promise<Job>
  search(tripId: Id, query: string): Promise<Place[]>
  /** Names a Discord channel and says whether the signed-in member can read it (GET /channels/:id). */
  channel(channelId: Id): Promise<ChannelInfo>
  routes(tripId: Id, version: number, from: Id, to: Id, modes: Mode[]): Promise<RouteOption[]>
  calendar(tripId: Id, version: number): Promise<string>
  /** Every accepted version of the trip, newest first (GET /trips/{t}/versions). */
  versions(tripId: Id): Promise<VersionSummary[]>
  /** One accepted version as it was (GET /trips/{t}/versions/{n}). */
  version(tripId: Id, version: number): Promise<AcceptedPlan>
  /** The shared AI chat: the newest `limit` entries, or the ones just before `before` (GET /trips/{t}/chat). */
  chat(tripId: Id, options?: { before?: Id; limit?: number }): Promise<ChatPage>
  command(tripId: Id, command: SyncCommand, key: string): Promise<TripView>
  /** Leaving or deleting the trip: the caller can no longer read it, so the answer is a TripExit. */
  command(tripId: Id, command: ExitCommand, key: string): Promise<TripExit>
  command(tripId: Id, command: AsyncCommand, key: string): Promise<JobRef>
}

export class RequestError extends Error {
  constructor(readonly status: number, readonly detail: ApiError['error']) {
    super(detail.message)
    this.name = 'RequestError'
  }
}

/** The server could not be reached (no connection, timed out): the one failure the app answers by showing its saved copy. */
export class NetworkError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NetworkError'
  }
}

export type SessionSource = {
  accessToken(): string | null | Promise<string | null>
  onUnauthorized?(accessToken: string): void | Promise<void>
  /** The server slid the session: it now ends at `expiresAt` (X-Session-Expires-At on any authenticated response, or `expiresAt` of GET /me). */
  onExpires?(accessToken: string, expiresAt: string): void
}

/** The header every authenticated response carries. Exposed to the browser through Access-Control-Expose-Headers. */
export const sessionExpiryHeader = 'X-Session-Expires-At'

/** A trip or proposal to open, optionally joining the trip first. */
/** `invite` is the trip's invite token from a join link. */
export type TripDestination = { tripId: string; proposalId?: string; join?: boolean; invite?: string }
/** The create-trip form for a Discord channel, from the link the bot posts where a channel has no trip yet. */
export type NewTripTarget = { channelId: string; guildId?: string }
export type NewTripDestination = { newTrip: NewTripTarget }
export type Destination = TripDestination | NewTripDestination

let actionSequence = 0
export function actionKey(): string {
  return `mobile-${Date.now().toString(36)}-${(++actionSequence).toString(36)}-${Math.random().toString(36).slice(2)}`
}

export function isLocalHost(host: string) {
  if (host === 'localhost' || host === '[::1]') return true
  if (!/^(?:[0-9]{1,3}\.){3}[0-9]{1,3}$/.test(host)) return false
  const [a, b, c, d] = host.split('.').map(Number)
  if ([a, b, c, d].some((part) => part > 255)) return false
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)
}

export function serverOrigin(value: string): string {
  const input = value.trim()
  const match = /^(https?):\/\/(\[::1\]|[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::([0-9]{1,5}))?(?:\/(?:api\/v1\/?)?)?$/i.exec(input)
  if (!match) throw new Error('Enter the HTTPS server address, without credentials or a trip path.')
  const [, protocol, host, port] = match
  const hostname = host.toLowerCase()
  const scheme = protocol.toLowerCase()
  if (scheme === 'http' && !isLocalHost(hostname)) {
    throw new Error('Use an HTTPS address. HTTP is available only on this device or a private network.')
  }
  if (port && (+port < 1 || +port > 65535)) throw new Error('Enter a valid server port.')
  return `${scheme}://${hostname}${port ? `:${Number(port)}` : ''}`
}

/** The server address as other people can open it: https, and not a loopback or private address. Null otherwise. */
export function publicServerUrl(value: string | null | undefined): string | null {
  if (!value) return null
  try {
    const origin = serverOrigin(value)
    const host = new URL(origin).hostname
    return origin.startsWith('https://') && !isLocalHost(host) && host.includes('.') && !host.endsWith('.local') ? origin : null
  } catch {
    return null
  }
}

/**
 * The address invite links are built on: the public https address other people can open. A test connection (a developer's pasted token) also
 * offers its own address, so the link's shape can be checked against a local server; such a link only opens on that machine.
 */
export function inviteBase(serverUrl: string | null | undefined, testConnection = false): string | null {
  const open = publicServerUrl(serverUrl)
  if (open || !testConnection || !serverUrl) return open
  try { return serverOrigin(serverUrl) } catch { return null }
}

export function createApiClient(address: string, session: SessionSource, http: typeof fetch = fetch): WaymarkClient {
  const base = `${serverOrigin(address)}/api/v1`
  const tripPath = (id: Id) => `/trips/${encodeURIComponent(id)}`
  const query = (path: string, values: Record<string, string | number>) => {
    const pairs = Object.entries(values).map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    return pairs.length ? `${path}?${pairs.join('&')}` : path
  }

  async function request<T>(path: string, opts: { post?: boolean; data?: object; key?: string; text?: boolean; anonymous?: boolean } = {}): Promise<T> {
    const token = opts.anonymous ? null : await session.accessToken()
    if (!token && !opts.anonymous) throw new RequestError(401, { code: 'UNAUTHENTICATED', message: 'Sign in to open this trip.' })
    const headers: Record<string, string> = { Accept: opts.text ? 'text/calendar' : 'application/json' }
    if (token) headers.Authorization = `Bearer ${token}`
    if (opts.data) headers['Content-Type'] = 'application/json'
    if (opts.key) headers['Idempotency-Key'] = opts.key
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15_000)
    try {
      let response: Response
      try {
        response = await http(`${base}${path}`, {
          method: opts.post ? 'POST' : 'GET', headers, signal: controller.signal,
          body: opts.data ? JSON.stringify(opts.data) : undefined,
        })
      } catch {
        throw new NetworkError(controller.signal.aborted ? 'The server took too long to respond.' : 'Could not reach the trip server. Check its address and your connection.')
      }
      const slid = token ? response.headers?.get(sessionExpiryHeader) : null
      if (token && slid) session.onExpires?.(token, slid)
      if (!response.ok) {
        if (response.status === 401 && token) await session.onUnauthorized?.(token)
        const parsed = await response.json().catch(() => null) as Partial<ApiError> | null
        const fallbackMessage = response.status === 403 ? 'This Discord account cannot open the trip.' : `The trip server returned ${response.status}.`
        throw new RequestError(response.status, parsed?.error?.message ? parsed.error : { code: `HTTP_${response.status}`, message: fallbackMessage })
      }
      return (opts.text ? await response.text() : await response.json()) as T
    } finally {
      clearTimeout(timer)
    }
  }

  function command(id: Id, command: SyncCommand, key: string): Promise<TripView>
  function command(id: Id, command: ExitCommand, key: string): Promise<TripExit>
  function command(id: Id, command: AsyncCommand, key: string): Promise<JobRef>
  function command(id: Id, command: Command, key: string) {
    return request<TripView | TripExit | JobRef>(`${tripPath(id)}/commands`, { post: true, data: command, key })
  }

  return {
    capabilities: () => request<unknown>('/capabilities', { anonymous: true }).then(parseCapabilities, (err) => {
      // A server from before this endpoint answers 404: it supports no provider-backed feature.
      if (err instanceof RequestError && err.status === 404) return noCapabilities
      throw err
    }),
    me: async () => {
      const me = await request<Me>('/me')
      const token = await session.accessToken()
      if (token && typeof me.expiresAt === 'string') session.onExpires?.(token, me.expiresAt)
      return me
    },
    trips: () => request<TripInfo[]>('/trips'),
    create: (data, key) => request<TripInfo>('/trips', { post: true, data, key }),
    join: (id, key, invite) => request<TripView>(`${tripPath(id)}/join`, { post: true, key, ...(invite && { data: { invite } }) }),
    chat: (id, options = {}) => request<ChatPage>(query(`${tripPath(id)}/chat`, {
      ...(options.before !== undefined && { before: options.before }), ...(options.limit !== undefined && { limit: options.limit }),
    })),
    view: (id) => request<TripView>(tripPath(id)),
    proposal: (id, proposal) => request<Proposal>(`${tripPath(id)}/proposals/${encodeURIComponent(proposal)}`),
    job: (id, job) => request<Job>(`${tripPath(id)}/jobs/${encodeURIComponent(job)}`),
    search: (id, q) => request<Place[]>(query(`${tripPath(id)}/places/search`, { q })),
    channel: (id) => request<ChannelInfo>(`/channels/${encodeURIComponent(id)}`),
    routes: (id, version, from, to, modes) => request<RouteOption[]>(query(`${tripPath(id)}/routes`, { version, from, to, modes: modes.join(',') })),
    calendar: (id, version) => request<string>(query(`${tripPath(id)}/calendar.ics`, { version }), { text: true }),
    versions: (id) => request<VersionSummary[]>(`${tripPath(id)}/versions`),
    version: (id, version) => request<AcceptedPlan>(`${tripPath(id)}/versions/${encodeURIComponent(String(version))}`),
    command,
  }
}
