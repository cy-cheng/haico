import type { Destination } from './api'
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

// Links carry trip identifiers. The session and API address come from the app.
// Valid: waymark://trips/{t}[/proposals/{p}][?join=1], and the same path on an https origin the app trusts.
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
    if (url.search && url.search !== '?join=1') return null
    const match = /^\/trips\/([^/]+)(?:\/proposals\/([^/]+))?\/?$/.exec(path)
    if (!match) return null
    const ids = match.slice(1).filter(Boolean).map(decodeURIComponent)
    if (ids.some(id => id === '.' || id === '..' || !/^[A-Za-z0-9_.:-]{1,128}$/.test(id))) return null
    return { tripId: ids[0], ...(ids[1] && { proposalId: ids[1] }), ...(url.search && { join: true }) }
  } catch {
    return null
  }
}

/** Every link the app reacts to: a trip or proposal to open, or the return from the sign-in browser. Anything else is null. */
export function readLink(link: string | null, trustedOrigin?: string | readonly (string | null | undefined)[]): Link | null {
  const callback = readAuthCallback(link)
  if (callback) return { kind: 'auth', callback }
  const destination = readDestination(link, trustedOrigin)
  return destination ? { kind: 'destination', destination } : null
}
