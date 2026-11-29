import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Member } from '@waymark/contracts'
import { transaction, type Migration } from '../db/index.js'

export const authMigration: Migration = {
  id: 'auth-v1',
  sql: `
    CREATE TABLE users (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      created_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE auth_logins (
      oauth_state TEXT PRIMARY KEY NOT NULL,
      app_state TEXT NOT NULL,
      code_challenge TEXT NOT NULL,
      binding_hash TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      used_at INTEGER
    ) STRICT;
    CREATE TABLE auth_codes (
      code_hash TEXT PRIMARY KEY NOT NULL,
      member_id TEXT NOT NULL,
      code_challenge TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      used_at INTEGER
    ) STRICT;
    CREATE TABLE sessions (
      token_hash TEXT PRIMARY KEY NOT NULL,
      member_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      revoked_at INTEGER
    ) STRICT;
    CREATE INDEX sessions_member ON sessions (member_id);
    CREATE TABLE server_secrets (
      name TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL
    ) STRICT;
  `,
}

// Where the browser goes after Discord: 'app' is the waymark:// deep link, 'web' is the web app served from the public origin.
export const authWebReturnMigration: Migration = {
  id: 'auth-v2-return',
  sql: `ALTER TABLE auth_logins ADD COLUMN return_to TEXT NOT NULL DEFAULT 'app';`,
}

export type LoginReturn = 'app' | 'web'

export const loginTtlMs = 10 * 60 * 1000
export const codeTtlMs = 60 * 1000
// A session slides: every request that is not throttled away pushes its end to now + 7 days, but never past 30 days after sign-in.
export const sessionSlideMs = 7 * 24 * 60 * 60 * 1000
export const sessionMaxMs = 30 * 24 * 60 * 60 * 1000
// Extending writes to the database, so a session is extended at most once an hour (when the extension would be at least that long).
export const sessionTouchMs = 60 * 60 * 1000
// Dead sessions stay in the table for a day before they are purged.
const purgeGraceMs = 24 * 60 * 60 * 1000

const sha256 = (value: string) => createHash('sha256').update(value).digest()
const hash = (value: string) => sha256(value).toString('hex')
const token = () => randomBytes(32).toString('base64url')

export function s256(verifier: string): string {
  return sha256(verifier).toString('base64url')
}

// Expired rows have no further use. The server also runs this on a timer, so rows an anonymous visitor started do not wait for the next login.
export function purgeExpired(db: DatabaseSync, now: number): void {
  transaction(db, () => {
    db.prepare('DELETE FROM auth_logins WHERE expires_at < ?').run(now - loginTtlMs)
    db.prepare('DELETE FROM auth_codes WHERE expires_at < ?').run(now - codeTtlMs)
    db.prepare('DELETE FROM sessions WHERE expires_at < ? OR revoked_at < ?').run(now - purgeGraceMs, now - purgeGraceMs)
  })
}

// Starts a Discord login. The binding goes into a cookie on the browser that began the flow.
export function beginLogin(db: DatabaseSync, input: { appState: string; challenge: string; now: number; returnTo?: LoginReturn }) {
  const oauthState = token()
  const binding = token()
  transaction(db, () => {
    purgeExpired(db, input.now)
    db.prepare('INSERT INTO auth_logins (oauth_state, app_state, code_challenge, binding_hash, expires_at, return_to) VALUES (?, ?, ?, ?, ?, ?)')
      .run(oauthState, input.appState, input.challenge, hash(binding), input.now + loginTtlMs, input.returnTo ?? 'app')
  })
  return { oauthState, binding }
}

// Spends the one-time OAuth state if it is unexpired and belongs to this browser.
export function consumeLogin(db: DatabaseSync, input: { oauthState: string; binding: string; now: number }) {
  const row = db.prepare(`UPDATE auth_logins SET used_at = ? WHERE oauth_state = ? AND binding_hash = ?
    AND used_at IS NULL AND expires_at > ? RETURNING app_state, code_challenge, return_to`)
    .get(input.now, input.oauthState, hash(input.binding), input.now)
  return row ? { appState: String(row.app_state), challenge: String(row.code_challenge), returnTo: (row.return_to === 'web' ? 'web' : 'app') as LoginReturn } : null
}

export function upsertUser(db: DatabaseSync, member: Member, now: number): void {
  db.prepare(`INSERT INTO users (id, name, created_at) VALUES (?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name`).run(member.id, member.name, now)
}

// A Waymark code is bound to one member and one PKCE challenge, and lives for 60 seconds.
export function issueCode(db: DatabaseSync, input: { memberId: string; challenge: string; now: number }): string {
  const code = token()
  db.prepare('INSERT INTO auth_codes (code_hash, member_id, code_challenge, expires_at) VALUES (?, ?, ?, ?)')
    .run(hash(code), input.memberId, input.challenge, input.now + codeTtlMs)
  return code
}

export type IssuedSession = { accessToken: string; expiresAt: number }

// Spends the code in one transaction, then checks the verifier. A wrong verifier also burns the code.
export function exchangeCode(db: DatabaseSync, input: { code: string; verifier: string; now: number }): (IssuedSession & { memberId: string }) | null {
  return transaction(db, () => {
    const row = db.prepare(`UPDATE auth_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?
      RETURNING member_id, code_challenge`).get(input.now, hash(input.code), input.now)
    if (!row) return null
    const expected = Buffer.from(String(row.code_challenge))
    const actual = Buffer.from(s256(input.verifier))
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null
    return { memberId: String(row.member_id), ...createSession(db, String(row.member_id), input.now) }
  })
}

export function createSession(db: DatabaseSync, memberId: string, now: number): IssuedSession {
  const accessToken = token()
  const expiresAt = now + sessionSlideMs
  db.prepare('INSERT INTO sessions (token_hash, member_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .run(hash(accessToken), memberId, now, expiresAt)
  return { accessToken, expiresAt }
}

// The member a live session belongs to, and when it now ends. A live session is extended as described above.
export function authenticateSession(db: DatabaseSync, accessToken: string, now: number): { memberId: string; expiresAt: number } | null {
  const key = hash(accessToken)
  const row = db.prepare('SELECT member_id, created_at, expires_at FROM sessions WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ?')
    .get(key, now)
  if (!row) return null
  let expiresAt = Number(row.expires_at)
  const slid = Math.min(now + sessionSlideMs, Number(row.created_at) + sessionMaxMs)
  if (slid - expiresAt >= sessionTouchMs) {
    db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ? AND revoked_at IS NULL AND expires_at < ?').run(slid, key, slid)
    expiresAt = slid
  }
  return { memberId: String(row.member_id), expiresAt }
}

export function sessionMember(db: DatabaseSync, accessToken: string, now: number): string | null {
  return authenticateSession(db, accessToken, now)?.memberId ?? null
}

export function revokeSession(db: DatabaseSync, accessToken: string, now: number): boolean {
  return db.prepare('UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ?')
    .run(now, hash(accessToken), now).changes > 0
}

// A signed-in Discord account, or a member found in any trip (the seeded demo members have no account row).
export function findMember(db: DatabaseSync, id: string): Member | null {
  const user = db.prepare('SELECT id, name FROM users WHERE id = ?').get(id)
  if (user) return { id: String(user.id), name: String(user.name) }
  const row = db.prepare(`SELECT member.value AS member FROM trips, json_each(trips.snapshot, '$.members') AS member
    WHERE json_extract(member.value, '$.id') = ? LIMIT 1`).get(id)
  if (!row) return null
  // A person, not a seat in one trip: the role belongs to the trip and is left out.
  const { id: memberId, name } = JSON.parse(String(row.member)) as Member
  return { id: memberId, name }
}

// The configured secret wins. Otherwise one random key is created and kept in SQLite so links survive restarts.
export function signingSecret(db: DatabaseSync, configured: string | null): string {
  if (configured) return configured
  return transaction(db, () => {
    const row = db.prepare("SELECT value FROM server_secrets WHERE name = 'signing'").get()
    if (row) return String(row.value)
    const value = randomBytes(32).toString('base64url')
    db.prepare("INSERT INTO server_secrets (name, value) VALUES ('signing', ?)").run(value)
    return value
  })
}
