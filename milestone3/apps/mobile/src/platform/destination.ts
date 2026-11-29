import type { Destination, NewTripDestination } from './api'
import { readAuthCallback, type AuthCallback } from './auth'

/** What an incoming link asks the app to do. */
export type Link =
  | { kind: 'destination'; destination: Destination }
  | { kind: 'auth'; callback: AuthCallback }

function trusts(trusted: string | readonly (string | null | undefined)[] | undefined, origin: string): boolean {
  for (const entry of typeof trusted === 'string' ? [trusted] : trusted ?? []) {
    try {
      if (entry && new URL(entry).origin === origin) return true
    } catch { /* an empty or odd entry trusts nothing */ }
  }
  return false
}

// ?guild={g}&channel={c}: the channel is required and nothing else is accepted, so a link cannot carry anything else into the form.
// `web=1` is also allowed: the server's "continue in your browser" link adds it, and it changes nothing here.
function readNewTrip(url: URL): NewTripDestination | null {
  const names = [...url.searchParams.keys()]
  if (names.length !== new Set(names).size || names.some(name => name !== 'guild' && name !== 'channel' && name !== 'web')) return null
  if (url.searchParams.has('web') && url.searchParams.get('web') !== '1') return null
  const channelId = url.searchParams.get('channel')
  const guildId = url.searchParams.get('guild')
  const valid = (id: string | null): id is string => !!id && /^[A-Za-z0-9_-]{1,64}$/.test(id)
  if (!valid(channelId) || (guildId !== null && !valid(guildId))) return null
  return { newTrip: { channelId, ...(guildId !== null && { guildId }) } }
}

// Links carry trip identifiers. The session and API address come from the app.
// Valid: waymark://trips/{t}[/proposals/{p}][?join=1] or waymark://trips/new?[guild={g}&]channel={c}, and the same paths on an https
// origin the app trusts.
export function readDestination(link: string | null, trustedOrigin?: string | readonly (string | null | undefined)[]): Destination | null {
  if (!link) return null
  try {
    const url = new URL(link)
    if (url.username || url.password || url.hash) return null
    let path: string
    if (url.protocol === 'waymark:' && url.hostname === 'trips' && !url.port) {
      path = '/trips' + url.pathname
    } else if (['http:', 'https:'].includes(url.protocol) && url.origin !== 'null' && trusts(trustedOrigin, url.origin)) {
      path = url.pathname
    } else {
      return null
    }
    // "new" is the create-trip page, not a trip: it is read here and nowhere below, so it can never become a trip ID.
    if (/^\/trips\/new\/?$/.test(path)) return readNewTrip(url)
    // ?join=1 joins the trip; the server's "continue in your browser" link adds web=1, which only says the page is the web app.
    const query = url.search === '?web=1' ? '' : url.search === '?join=1&web=1' ? '?join=1' : url.search
    if (query && query !== '?join=1') return null
    const match = /^\/trips\/([^/]+)(?:\/proposals\/([^/]+))?\/?$/.exec(path)
    if (!match) return null
    const ids = match.slice(1).filter(Boolean).map(decodeURIComponent)
    if (ids.some(id => id === '.' || id === '..' || id === 'new' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(id))) return null
    return { tripId: ids[0], ...(ids[1] && { proposalId: ids[1] }), ...(query && { join: true }) }
  } catch {
    return null
  }
}

/** Every link the app reacts to: a trip or proposal to open, or the return from the sign-in browser (on web: `<webOrigin>/auth/callback`). Anything else is null. */
export function readLink(link: string | null, trustedOrigin?: string | readonly (string | null | undefined)[], webOrigin?: string | null): Link | null {
  const callback = readAuthCallback(link, webOrigin)
  if (callback) return { kind: 'auth', callback }
  const destination = readDestination(link, trustedOrigin)
  return destination ? { kind: 'destination', destination } : null
}
