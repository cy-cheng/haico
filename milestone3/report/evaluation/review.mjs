// From milestone3: node --import tsx report/evaluation/review.mjs
// Append --tcp to use real loopback sockets instead of Fastify's in-process HTTP transport.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApiClient, RequestError } from '../../apps/mobile/src/platform/api.ts'
import { openDatabase, seedDemo } from '../../apps/server/src/db/index.ts'
import { buildLocalServer } from '../../apps/server/src/http/server.ts'
import { seedReviewDemo } from '../../apps/server/src/review/seed-proposal.ts'

const tcp = process.argv.includes('--tcp')
const trip = 'osaka'
const apply = { kind: 'decide', proposalId: 'p7', action: 'apply' }
const keep = { ...apply, action: 'reject' }

// Each branch uses its own disk database. Reopening it issues new demo sessions.
async function withServer(path, run) {
  const db = openDatabase(path)
  seedDemo(db)
  seedReviewDemo(db)
  const sessions = new Map()
  const tokens = ['alex', 'mia'].map(memberId => {
    const token = randomUUID()
    sessions.set(token, { memberId, expiresAt: Date.now() + 60_000 })
    return token
  })
  const app = buildLocalServer(db, sessions)
  try {
    const origin = tcp ? await app.listen({ host: '127.0.0.1', port: 0 }) : 'http://127.0.0.1'
    const send = tcp ? fetch : async (url, init) => {
      const request = new URL(url)
      const response = await app.inject({
        method: init.method, url: request.pathname + request.search, headers: init.headers, payload: init.body,
      })
      return new Response(response.rawPayload, { status: response.statusCode, headers: response.headers })
    }
    const [alex, mia] = tokens.map(token => createApiClient(origin, { accessToken: () => token }, send))
    assert.equal((await alex.me()).id, 'alex')
    assert.equal((await mia.me()).id, 'mia')
    return await run(alex, mia)
  } finally {
    await app.close()
    db.close()
  }
}

async function expectError(request, status, code) {
  let detail
  await assert.rejects(request, err => {
    assert.ok(err instanceof RequestError)
    assert.equal(err.status, status)
    assert.equal(err.detail.code, code)
    detail = { status: err.status, code: err.detail.code, current: err.detail.current }
    return true
  })
  return detail
}

async function applyAndConfirm(path) {
  const evidence = await withServer(path, async (alex, mia) => {
    const original = (await alex.view(trip)).accepted
    const proposal = await alex.proposal(trip, 'p7')
    assert.deepEqual(proposal.base, { planVersion: 1, memoryRevision: 4 })
    assert.deepEqual((await mia.view(trip)).accepted, original)
    const updated = (await alex.command(trip, apply, 'apply-p7')).accepted
    assert.deepEqual(updated, { version: 2, itinerary: proposal.preview, confirmedBy: [] })
    const first = original.itinerary.days
    const next = updated.itinerary.days
    assert.deepEqual(next.slice(0, 2), first.slice(0, 2))
    assert.deepEqual(next[2].stops, first[2].stops.filter(s => s.id !== 'sCastle'))
    assert.equal(first[2].departAt, '2026-11-22T08:30:00+09:00')
    assert.equal(next[2].departAt, '2026-11-22T11:00:00+09:00')
    assert.deepEqual(next[2].split, first[2].split)
    const meeting = next[2].stops.find(s => s.id === next[2].split.meetingStopId)
    assert.deepEqual([meeting.candidateId, meeting.start], ['namba', '2026-11-22T16:00:00+09:00'])
    const confirmed = await mia.command(trip, { kind: 'confirm', planVersion: 2 }, 'mia-confirms-v2')
    assert.deepEqual(confirmed.accepted.confirmedBy, ['mia'])
    assert.deepEqual((await alex.view(trip)).accepted, confirmed.accepted)
    const calendars = await Promise.all([1, 2].map(v => mia.calendar(trip, v)))
    assert.match(calendars[0], /SUMMARY:Osaka Castle\r\n/)
    assert.doesNotMatch(calendars[1], /SUMMARY:Osaka Castle\r\n/)
    const events = calendars[1].split('BEGIN:VEVENT').slice(1)
    assert.ok(events.some(e => e.includes('SUMMARY:Namba Station') && e.includes('DTSTART:20261122T070000Z')))
    const calendarEventCounts = calendars.map(calendar => calendar.split('BEGIN:VEVENT').length - 1)
    assert.deepEqual(calendarEventCounts, [7, 6])
    return {
      start: [first[2].departAt, next[2].departAt], daysPreserved: 2,
      branchesPreserved: next[2].split.branches.length, meeting: meeting.start,
      members: confirmed.members.length, confirmedBy: confirmed.accepted.confirmedBy,
      calendarEventCounts,
    }
  })
  evidence.afterRestart = await withServer(path, async (alex, mia) => {
    const accepted = (await alex.view(trip)).accepted
    assert.deepEqual([accepted.version, accepted.confirmedBy], [2, ['mia']])
    assert.equal((await mia.proposal(trip, 'p7')).status, 'accepted')
    return { version: accepted.version, confirmedBy: accepted.confirmedBy }
  })
  return evidence
}

async function keepOriginal(alex, mia) {
  const original = (await alex.view(trip)).accepted
  const kept = await mia.command(trip, keep, 'keep-p7')
  assert.deepEqual(kept.accepted, original)
  assert.deepEqual(kept.pending, [])
  assert.ok(kept.accepted.itinerary.days[2].stops.some(s => s.id === 'sCastle'))
  const status = (await alex.proposal(trip, 'p7')).status
  assert.equal(status, 'rejected')
  const lateApply = await expectError(alex.command(trip, apply, 'late-apply'), 409, 'ALREADY_DECIDED')
  return { version: kept.accepted.version, status, pending: kept.pending.length, lateApply }
}

async function staleProposal(alex, mia) {
  const original = await alex.view(trip)
  const proposal = await alex.proposal(trip, 'p7')
  const edited = await mia.command(trip, {
    kind: 'edit_memory', memoryRevision: original.memory.revision, edit: { kind: 'exclude', candidateId: 'bamboo' },
  }, 'exclude-bamboo')
  assert.deepEqual(edited.pending, [])
  const applyError = await expectError(alex.command(trip, apply, 'apply-cached-preview'), 409, 'STALE_BASE')
  assert.deepEqual(applyError.current, { planVersion: 1, memoryRevision: 5 })
  const status = (await alex.proposal(trip, 'p7')).status
  assert.equal(status, 'stale')
  const after = await mia.view(trip)
  assert.deepEqual(after.accepted, original.accepted)
  const excluded = after.memory.candidates.find(candidate => candidate.id === 'bamboo')
  assert.equal(excluded?.state, 'excluded')
  return { proposalBase: proposal.base, currentRevision: after.memory.revision, status, applyError,
    excludedCandidate: excluded.label, acceptedVersion: after.accepted.version }
}

const dir = mkdtempSync(join(tmpdir(), 'waymark-report-'))
try {
  const review = await applyAndConfirm(join(dir, 'apply.sqlite'))
  const rejection = await withServer(join(dir, 'keep.sqlite'), keepOriginal)
  const stale = await withServer(join(dir, 'stale.sqlite'), staleProposal)
  console.log(JSON.stringify({ node: process.version, transport: tcp ? 'TCP' : 'Fastify.inject', review, rejection, stale }, null, 2))
} finally {
  rmSync(dir, { recursive: true, force: true })
}
