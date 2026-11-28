import { createHmac, timingSafeEqual } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { CalendarLink } from '@waymark/contracts'
import { signingSecret } from '../auth/store.js'
import { setupServer } from '../http/setup.js'
import type { ServerConfig } from '../config.js'

export const calendarLinkTtlSeconds = 15 * 60
const maxTtlSeconds = 24 * 60 * 60

function mac(secret: string, tripId: string, version: number, memberId: string, exp: number): Buffer {
  return createHmac('sha256', secret).update(['calendar', tripId, version, memberId, exp].join('\n')).digest()
}

// A link for one member and one accepted version. It is not a login: the download route still checks that the member
// belongs to the trip. Put it in an ephemeral reply, not a card that stays in the channel, because it expires.
export function signCalendarUrl(input: {
  publicUrl: string; secret: string; tripId: string; version: number; memberId: string; ttlSeconds?: number; now?: number
}): CalendarLink {
  const ttl = input.ttlSeconds ?? calendarLinkTtlSeconds
  if (!Number.isSafeInteger(input.version) || input.version < 1) throw new Error('Choose an accepted version.')
  if (!(ttl > 0) || ttl > maxTtlSeconds) throw new Error('A calendar link lasts between 1 second and 24 hours.')
  const exp = Math.floor((input.now ?? Date.now()) / 1000) + Math.ceil(ttl)
  const url = new URL('/calendar/' + encodeURIComponent(input.tripId) + '.ics', input.publicUrl)
  url.search = new URLSearchParams({
    version: String(input.version), member: input.memberId, exp: String(exp),
    sig: mac(input.secret, input.tripId, input.version, input.memberId, exp).toString('base64url'),
  }).toString()
  return { url: url.href, expiresAt: new Date(exp * 1000).toISOString() }
}

export function verifyCalendarLink(secret: string, input: {
  tripId: string; version: number; memberId: string; exp: number; sig: string; now?: number
}): boolean {
  if (!Number.isSafeInteger(input.exp) || input.exp * 1000 <= (input.now ?? Date.now())) return false
  const expected = mac(secret, input.tripId, input.version, input.memberId, input.exp)
  const actual = Buffer.from(input.sig, 'base64url')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

export type CalendarLinks = (tripId: string, version: number, memberId: string, ttlSeconds?: number) => CalendarLink

// The helper the Discord cards call. It uses the same secret as the download route.
export function calendarLinks(db: DatabaseSync, config: Pick<ServerConfig, 'publicUrl' | 'signingSecret'>): CalendarLinks {
  setupServer(db)
  const secret = signingSecret(db, config.signingSecret)
  return (tripId, version, memberId, ttlSeconds) =>
    signCalendarUrl({ publicUrl: config.publicUrl, secret, tripId, version, memberId, ttlSeconds })
}
