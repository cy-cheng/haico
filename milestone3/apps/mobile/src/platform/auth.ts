import type { ApiError, MobileSession } from '@waymark/contracts'
import { RequestError, serverOrigin } from './api'

// Sign in with Discord from the app (IMPLEMENTATION_PLAN.md, flow C, steps C-3 to C-5):
//   1. make a random state and a PKCE verifier, keep them, open the system browser on GET /api/v1/auth/discord;
//   2. Discord and the server send the browser back to waymark://auth/callback?state&code (or error=access_denied);
//   3. POST /api/v1/auth/mobile/exchange {code, code_verifier} returns a 24-hour bearer session.
// The browser build follows the same steps with `return=web`: Discord sends the tab back to <origin>/auth/callback?state&code, the
// verifier and state wait in sessionStorage, and the exchange goes to POST /api/v1/auth/exchange. The session token is kept in localStorage.
// Everything here is plain TypeScript so it runs under Node in the tests. The phone-specific parts (secure storage,
// the browser, random numbers) are passed in; see native.ts.

export const authCallbackUrl = 'waymark://auth/callback'

export type KeyValue = {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  remove(key: string): Promise<void>
}

export type Entropy = {
  randomBytes(count: number): Uint8Array | Promise<Uint8Array>
  sha256(data: Uint8Array): Promise<Uint8Array>
}

/** The session as kept on the device. `origin` is the server that issued it. */
export type StoredSession = { accessToken: string; expiresAt: string; origin: string }
export type PendingLogin = { state: string; verifier: string; origin: string; startedAt: number }
export type AuthCallback = { state: string; code: string } | { state: string; error: 'access_denied' }

const keys = { session: 'waymark.session', login: 'waymark.login', link: 'waymark.link' } as const
/** The server keeps the browser binding for ten minutes, so a longer-lived login attempt is dead anyway. */
const loginLifetimeMs = 10 * 60_000
const expirySkewMs = 30_000

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

/** RFC 4648 base64url without padding. */
export function base64url(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0)
    out += alphabet[n >> 18] + alphabet[(n >> 12) & 63]
    if (i + 1 < bytes.length) out += alphabet[(n >> 6) & 63]
    if (i + 2 < bytes.length) out += alphabet[n & 63]
  }
  return out
}

export type Pkce = { state: string; verifier: string; challenge: string }

/** 24 random bytes of state, a 32-byte verifier (43 characters) and its S256 challenge. */
export async function createPkce(entropy: Entropy): Promise<Pkce> {
  const state = base64url(await entropy.randomBytes(24))
  const verifier = base64url(await entropy.randomBytes(32))
  const ascii = Uint8Array.from(verifier, (char) => char.charCodeAt(0))
  return { state, verifier, challenge: base64url(await entropy.sha256(ascii)) }
}

/** `returnTo: 'web'` asks the server to send the browser back to its own /auth/callback instead of waymark://. */
export function authorizeUrl(origin: string, pkce: Pick<Pkce, 'state' | 'challenge'>, returnTo: 'app' | 'web' = 'app'): string {
  return `${serverOrigin(origin)}/api/v1/auth/discord?` + new URLSearchParams({
    state: pkce.state, code_challenge: pkce.challenge, code_challenge_method: 'S256', ...(returnTo === 'web' && { return: 'web' }),
  }).toString()
}

/**
 * Reads the redirect the server sends to the app: waymark://auth/callback, or on web `<webOrigin>/auth/callback` (the page's own origin;
 * a callback on any other origin is not ours). Anything else (other host, extra fields, odd values) is not a callback.
 */
export function readAuthCallback(link: string | null | undefined, webOrigin?: string | null): AuthCallback | null {
  if (!link) return null
  try {
    const url = new URL(link)
    if (url.username || url.password || url.hash) return null
    if (url.protocol === 'waymark:') {
      if (url.hostname !== 'auth' || url.pathname !== '/callback' || url.port) return null
    } else if (!webOrigin || url.origin === 'null' || url.origin !== new URL(webOrigin).origin || url.pathname !== '/auth/callback') {
      return null
    }
    const params = url.searchParams
    const names = [...params.keys()]
    if (names.length !== new Set(names).size || names.some((name) => !['state', 'code', 'error'].includes(name))) return null
    const state = params.get('state')
    if (!state || !/^[A-Za-z0-9._~-]{16,200}$/.test(state)) return null
    const code = params.get('code')
    const error = params.get('error')
    if (error !== null) return code === null && error === 'access_denied' ? { state, error } : null
    return code && code.length <= 200 ? { state, code } : null
  } catch {
    return null
  }
}

export async function exchangeCode(
  origin: string, code: string, verifier: string, http: typeof fetch = fetch, now: () => number = Date.now, endpoint: 'mobile/exchange' | 'exchange' = 'mobile/exchange',
): Promise<StoredSession> {
  const base = serverOrigin(origin)
  let response: Response
  try {
    response = await http(`${base}/api/v1/auth/${endpoint}`, {
      method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, code_verifier: verifier }),
    })
  } catch {
    throw new Error('Could not reach the trip server. Check your connection and try again.')
  }
  if (!response.ok) {
    const parsed = await response.json().catch(() => null) as Partial<ApiError> | null
    throw new RequestError(response.status, parsed?.error?.message ? parsed.error
      : { code: `HTTP_${response.status}`, message: `The trip server returned ${response.status}.` })
  }
  const session = await response.json().catch(() => null) as Partial<MobileSession> | null
  if (!session || session.tokenType !== 'Bearer' || typeof session.accessToken !== 'string' || !session.accessToken
    || typeof session.expiresAt !== 'string' || !Number.isFinite(Date.parse(session.expiresAt))) {
    throw new Error('The trip server sent a sign-in the app could not read.')
  }
  if (Date.parse(session.expiresAt) <= now()) throw new Error('The sign-in was already out of date. Check this device\'s clock and try again.')
  return { accessToken: session.accessToken, expiresAt: session.expiresAt, origin: base }
}

/** Ends the session on the server. Best effort: the device forgets it either way. */
export async function revokeSession(session: StoredSession, http: typeof fetch = fetch): Promise<void> {
  try {
    await http(`${serverOrigin(session.origin)}/api/v1/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${session.accessToken}` } })
  } catch {
    // Offline or already gone. The server expires the session by itself.
  }
}

export function sessionValid(session: Pick<StoredSession, 'expiresAt'> | null | undefined, now: number): boolean {
  return !!session && Date.parse(session.expiresAt) - expirySkewMs > now
}

/** Milliseconds until the app should treat the session as ended (the expiry less the safety margin `sessionValid` uses). Zero or less: now. */
export const msUntilExpiry = (session: Pick<StoredSession, 'expiresAt'>, now: number) => Date.parse(session.expiresAt) - expirySkewMs - now

/** Saving the slid expiry on every response would write storage every few seconds; it is kept when it moved this much. */
const persistEveryMs = 5 * 60_000

/**
 * The server slides a session forward each time it is used (7 days idle, 30 at most) and says so in `expiresAt` (GET /me) and the
 * X-Session-Expires-At header. Returns the session with that expiry, or null when the value is not a usable date.
 */
export function slideSession(session: StoredSession, expiresAt: string | null | undefined): StoredSession | null {
  const at = expiresAt ? Date.parse(expiresAt) : NaN
  if (!Number.isFinite(at) || at === Date.parse(session.expiresAt)) return null
  return { ...session, expiresAt: new Date(at).toISOString() }
}
/** Whether a slid session is worth writing to storage now (always when it ends earlier: the server shortened it). */
export function shouldPersistSlide(saved: Pick<StoredSession, 'expiresAt'>, next: Pick<StoredSession, 'expiresAt'>): boolean {
  const moved = Date.parse(next.expiresAt) - Date.parse(saved.expiresAt)
  return moved < 0 || moved >= persistEveryMs
}

async function readJson(store: KeyValue, key: string): Promise<Record<string, unknown> | null> {
  try {
    const raw = await store.get(key)
    const value = raw ? JSON.parse(raw) as unknown : null
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
  } catch {
    return null
  }
}

/** The saved session, or null. An expired or damaged one is deleted. */
export async function loadSession(store: KeyValue, now: number): Promise<StoredSession | null> {
  const value = await readJson(store, keys.session)
  if (value && typeof value.accessToken === 'string' && typeof value.expiresAt === 'string' && typeof value.origin === 'string') {
    const session = { accessToken: value.accessToken, expiresAt: value.expiresAt, origin: value.origin }
    if (sessionValid(session, now)) return session
  }
  if (value) await store.remove(keys.session).catch(() => undefined)
  return null
}
export const saveSession = (store: KeyValue, session: StoredSession) => store.set(keys.session, JSON.stringify(session))
export const clearSession = (store: KeyValue) => store.remove(keys.session).catch(() => undefined)

export async function loadPendingLogin(store: KeyValue, now: number): Promise<PendingLogin | null> {
  const value = await readJson(store, keys.login)
  if (value && typeof value.state === 'string' && typeof value.verifier === 'string' && typeof value.origin === 'string'
    && typeof value.startedAt === 'number' && now - value.startedAt < loginLifetimeMs && value.startedAt <= now + 60_000) {
    return { state: value.state, verifier: value.verifier, origin: value.origin, startedAt: value.startedAt }
  }
  if (value) await store.remove(keys.login).catch(() => undefined)
  return null
}
export const savePendingLogin = (store: KeyValue, login: PendingLogin) => store.set(keys.login, JSON.stringify(login))
export const clearPendingLogin = (store: KeyValue) => store.remove(keys.login).catch(() => undefined)

// The trip or proposal link the person came from, kept until it has been opened, so a cold start that needs a sign-in still
// lands there afterwards. It holds the link text only; `readDestination` checks it again when it is read back.
export async function loadPendingLink(store: KeyValue): Promise<string | null> {
  try {
    const value = await store.get(keys.link)
    return value && value.length <= 2048 ? value : null
  } catch {
    return null
  }
}
export const savePendingLink = (store: KeyValue, link: string) => store.set(keys.link, link).catch(() => undefined)
export const clearPendingLink = (store: KeyValue) => store.remove(keys.link).catch(() => undefined)

export type LoginOutcome =
  | { kind: 'signed-in'; session: StoredSession }
  /** The person refused on Discord (error=access_denied). */
  | { kind: 'denied' }
  /** The browser was closed without finishing. */
  | { kind: 'cancelled' }
  /** Not ours: no login waiting, another state, or a callback another handler already used. */
  | { kind: 'ignored' }
  | { kind: 'failed'; message: string }
  /** Web: the tab is leaving for Discord; the sign-in finishes when it comes back to /auth/callback. */
  | { kind: 'redirected' }

export type LoginDeps = {
  store: KeyValue
  entropy: Entropy
  http?: typeof fetch
  now?: () => number
  /** Web only: the page's own origin. A callback link on it is accepted, and its code goes to /auth/exchange. */
  webOrigin?: string
  /** Opens the system browser and resolves when it returns to `redirect` or is closed. */
  openAuth(url: string, redirect: string): Promise<{ type: string; url?: string }>
  /** How long a closed browser waits for a late redirect before the attempt is dropped. */
  settleMs?: number
  sleep?(ms: number): Promise<void>
}

// A callback can arrive twice (the browser result and the app's link event). The first one uses the state up.
const used = new Set<string>()

/** Handles waymark://auth/callback. Needs the login the app started, matched by state, and uses it once. */
export async function finishLogin(deps: Pick<LoginDeps, 'store' | 'http' | 'now' | 'webOrigin'>, link: string): Promise<LoginOutcome> {
  const callback = readAuthCallback(link, deps.webOrigin)
  if (!callback || used.has(callback.state)) return { kind: 'ignored' }
  const now = deps.now ?? Date.now
  const pending = await loadPendingLogin(deps.store, now())
  if (!pending || pending.state !== callback.state || used.has(callback.state)) return { kind: 'ignored' }
  used.add(callback.state)
  await clearPendingLogin(deps.store)
  if ('error' in callback) return { kind: 'denied' }
  try {
    const session = await exchangeCode(pending.origin, callback.code, pending.verifier, deps.http, now, link.startsWith('waymark:') ? 'mobile/exchange' : 'exchange')
    await saveSession(deps.store, session)
    return { kind: 'signed-in', session }
  } catch (err) {
    if (err instanceof RequestError && err.status === 401) return { kind: 'failed', message: 'The sign-in expired before it finished. Try again.' }
    return { kind: 'failed', message: err instanceof Error ? err.message : 'Could not finish signing in.' }
  }
}

/** Starts a sign-in and, if the browser comes back, finishes it. */
export async function beginLogin(deps: LoginDeps, origin: string): Promise<LoginOutcome> {
  const now = deps.now ?? Date.now
  let url: string
  const pkce = await createPkce(deps.entropy)
  try {
    url = authorizeUrl(origin, pkce)
  } catch (err) {
    return { kind: 'failed', message: err instanceof Error ? err.message : 'Check the server address.' }
  }
  await savePendingLogin(deps.store, { state: pkce.state, verifier: pkce.verifier, origin: serverOrigin(origin), startedAt: now() })
  let result: { type: string; url?: string }
  try {
    result = await deps.openAuth(url, authCallbackUrl)
  } catch {
    await clearPendingLogin(deps.store)
    return { kind: 'failed', message: 'Could not open the sign-in page.' }
  }
  if (result.type === 'success' && result.url) return finishLogin(deps, result.url)
  // Closed without a redirect. On Android the redirect can still arrive as a link a moment later: give it time, then
  // drop the verifier and state. The destination stays saved, so the person can try again.
  await (deps.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms))))(deps.settleMs ?? 1200)
  const left = await loadPendingLogin(deps.store, now())
  if (left?.state === pkce.state) await clearPendingLogin(deps.store)
  return { kind: 'cancelled' }
}

/**
 * Web: starts a sign-in by sending this tab to the server, which sends it to Discord and back to <origin>/auth/callback. The verifier and
 * state are kept in sessionStorage meanwhile (see webstore.ts). `navigate` is window.location.assign.
 */
export async function beginWebLogin(deps: Pick<LoginDeps, 'store' | 'entropy' | 'now'>, origin: string, navigate: (url: string) => void): Promise<LoginOutcome> {
  const now = deps.now ?? Date.now
  let url: string
  let pkce: Pkce
  try {
    pkce = await createPkce(deps.entropy)
    url = authorizeUrl(origin, pkce, 'web')
  } catch (err) {
    return { kind: 'failed', message: err instanceof Error ? err.message : 'Could not start the sign-in.' }
  }
  await savePendingLogin(deps.store, { state: pkce.state, verifier: pkce.verifier, origin: serverOrigin(origin), startedAt: now() })
  navigate(url)
  return { kind: 'redirected' }
}
