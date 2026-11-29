import { randomBytes, timingSafeEqual, createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Migration } from '../db/index.js'

// One invite token per trip, kept in a table of its own and not in the trip snapshot, so it never travels with the trip list,
// the channel lookup or anything the Discord bot reads. It is stored as is, not hashed: members must be able to see the link again
// (Manage → Invite), so a hash would be useless. It is the weaker secret by design: it only lets someone who can already read the
// trip's Discord channel join, and `rotate_invite` replaces it at any time.
export const inviteMigration: Migration = {
  id: 'trip-invites-v1',
  sql: `
    CREATE TABLE trip_invites (
      trip_id TEXT PRIMARY KEY NOT NULL,
      token TEXT NOT NULL,
      rotated_at INTEGER NOT NULL
    ) STRICT;
  `,
}

// What a token looks like in a link: base64url, 16 random bytes. Anything else is not worth putting in a page or a card.
export const invitePattern = /^[A-Za-z0-9_-]{16,64}$/

const newToken = () => randomBytes(16).toString('base64url')

// The trip's current token. Trips that existed before invites (the demo, an older database) get one the first time it is asked for.
export function ensureInvite(db: DatabaseSync, tripId: string, now = Date.now()): string {
  const found = db.prepare('SELECT token FROM trip_invites WHERE trip_id = ?').get(tripId)
  if (found) return String(found.token)
  db.prepare('INSERT OR IGNORE INTO trip_invites (trip_id, token, rotated_at) VALUES (?, ?, ?)').run(tripId, newToken(), now)
  return String(db.prepare('SELECT token FROM trip_invites WHERE trip_id = ?').get(tripId)!.token)
}

// Replaces the token: every link made before it stops working.
export function rotateInvite(db: DatabaseSync, tripId: string, now = Date.now()): string {
  const token = newToken()
  db.prepare(`INSERT INTO trip_invites (trip_id, token, rotated_at) VALUES (?, ?, ?)
    ON CONFLICT (trip_id) DO UPDATE SET token = excluded.token, rotated_at = excluded.rotated_at`).run(tripId, token, now)
  return token
}

const digest = (value: string) => createHash('sha256').update(value).digest()

export function inviteMatches(db: DatabaseSync, tripId: string, given: unknown): boolean {
  if (typeof given !== 'string' || !invitePattern.test(given)) return false
  return timingSafeEqual(digest(ensureInvite(db, tripId)), digest(given))
}
