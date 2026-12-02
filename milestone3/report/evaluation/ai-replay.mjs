// From milestone3: node --import tsx report/evaluation/ai-replay.mjs
// Only the provider's HTTP response is scripted. Each trial begins with an
// independent SQLite copy of the same synthetic trip and its seeded proposal.
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import { localConfig } from '../../apps/server/src/config.ts'
import { openDatabase, seedDemo } from '../../apps/server/src/db/index.ts'
import { buildServer } from '../../apps/server/src/http/server.ts'
import { openRouterFixtureModels, replayFetch } from '../../apps/server/src/model/fixtures.ts'
import { answer, change, day3, day3Request } from '../../apps/server/src/planner/fixtures.ts'
import { plannerFromEnv, registerPlanner } from '../../apps/server/src/planner/index.ts'
import { seedReviewDemo } from '../../apps/server/src/review/seed-proposal.ts'
import { readAttempts } from '../../apps/server/src/usage/index.ts'

const removalOnly = answer({ kind: 'patch', sourceIds: ['m3'], changes: [
  change({ kind: 'remove_stop', stopId: 'sCastle' }),
] })
const moveMeetup = answer({ kind: 'patch', sourceIds: ['m3'], changes: [
  change({ kind: 'retime', stopId: 'sMeet', start: '2026-11-22T17:00:00+09:00', end: '2026-11-22T17:15:00+09:00' }),
] })

async function runTrial(label, replies, reviewAction) {
  const db = openDatabase(':memory:')
  seedDemo(db)
  seedReviewDemo(db)
  const members = ['mia', 'alex']
  const { app, queue } = buildServer(db, {
    config: localConfig({ devSessions: true }),
    demoSessions: new Map(members.map(memberId => [`report-${memberId}`, { memberId, expiresAt: Date.now() + 60_000 }])),
  })
  try {
    const replay = replayFetch(...replies)
    const requestTexts = []
    const planner = plannerFromEnv({
      db, env: { OPENROUTER_API_KEY: 'replay-only', WAYMARK_MODEL_PLANNING: openRouterFixtureModels.planning },
      fetcher: (url, init) => {
        const payload = JSON.parse(init.body)
        assert.equal(payload.response_format.json_schema.name, 'waymark_revise')
        assert.equal(payload.response_format.json_schema.strict, true)
        requestTexts.push(payload.messages[1].content[0].text)
        return replay(url, init)
      },
    })
    registerPlanner(queue, planner)
    const base = '/api/v1/trips/osaka'
    const asMember = memberId => ({ authorization: `Bearer report-${memberId}` })
    async function get(path = '', memberId = 'mia') {
      const response = await app.inject({ url: base + path, headers: asMember(memberId) })
      assert.equal(response.statusCode, 200, response.body)
      return response.json()
    }
    async function post(memberId, payload, key, expectedStatus = 200) {
      const response = await app.inject({ method: 'POST', url: base + '/commands', payload,
        headers: { ...asMember(memberId), 'idempotency-key': key } })
      assert.equal(response.statusCode, expectedStatus, response.body)
      return response.json()
    }
    const before = await get()
    assert.equal(before.accepted.version, 1)
    assert.deepEqual(before.pending.map(item => item.id), ['p7'])
    const { jobId } = await post('mia', day3Request, 'report-day3', 202)
    await queue.drain()
    const job = await get('/jobs/' + jobId)
    const after = await get()
    assert.deepEqual(after.accepted, before.accepted, 'a response must not commit an itinerary')
    assert.ok(requestTexts[0].includes(day3Request.request.instruction))
    const attempts = readAttempts(db, 'osaka', { jobId, provider: 'openrouter' }).length
    assert.equal(attempts, requestTexts.length)
    const repair = requestTexts.find(text => text.includes('Your previous answer failed validation'))
    const record = { trial: label, jobStatus: job.status, error: job.error?.code ?? null,
      userFacingMessage: job.error?.message ?? null,
      providerReplayAttempts: attempts, repairRequested: Boolean(repair),
      repairReasons: repair?.split('\nValidation errors:\n')[1]?.split('\n') ?? [],
      acceptedVersion: after.accepted.version, acceptedPlanUnchanged: true,
      newPendingProposals: after.pending.filter(item => item.id !== 'p7').length }
    if (!reviewAction) {
      assert.equal(job.status, 'failed')
      assert.equal(record.error, 'UPSTREAM_UNAVAILABLE')
      assert.equal(record.providerReplayAttempts, 2)
      assert.ok(record.repairRequested)
      assert.match(record.repairReasons.join(' '), /meetup at Namba Station 16:00/)
      assert.deepEqual(after.pending, before.pending)
    } else {
      assert.equal(job.status, 'succeeded')
      assert.equal(job.result.kind, 'proposal')
      assert.equal(record.providerReplayAttempts, 1)
      assert.equal(record.repairRequested, false)
      assert.equal(record.newPendingProposals, 1)
      const proposalPath = '/proposals/' + job.result.proposalId
      const proposal = await get(proposalPath, 'alex')
      assert.notEqual(proposal.id, 'p7')
      assert.equal(proposal.status, 'pending')
      const days = proposal.preview.days
      const last = days[2]
      const original = before.accepted.itinerary.days
      const removedCastle = !last.stops.some(stop => stop.candidateId === 'castle')
      const movedDeparture = last.departAt === '2026-11-22T11:00:00+09:00'
      record.preview = { departure: last.departAt, removedCastle, movedDeparture,
        requestedEditsMet: Number(removedCastle) + Number(movedDeparture), requestedEdits: 2,
        otherDaysUnchanged: isDeepStrictEqual(days.slice(0, 2), original.slice(0, 2)),
        splitUnchanged: isDeepStrictEqual(last.split, original[2].split),
        meetup: last.stops.find(stop => stop.id === 'sMeet')?.start,
        warnings: proposal.warnings.map(warning => warning.code), differences: proposal.differences }
      assert.ok(removedCastle && record.preview.otherDaysUnchanged && record.preview.splitUnchanged)
      assert.equal(record.preview.meetup, '2026-11-22T16:00:00+09:00')
      assert.deepEqual(record.preview.warnings, [])

      const reviewed = await post('alex', { kind: 'decide', proposalId: proposal.id, action: reviewAction }, 'report-review')
      const finalStatus = (await get(proposalPath)).status
      if (reviewAction === 'apply') {
        assert.equal(record.preview.requestedEditsMet, 2)
        assert.equal(finalStatus, 'accepted')
        assert.deepEqual(reviewed.accepted, { version: 2, itinerary: proposal.preview, confirmedBy: [] })
        const confirmed = await post('mia', { kind: 'confirm', planVersion: 2 }, 'report-confirm')
        assert.deepEqual(confirmed.accepted, { ...reviewed.accepted, confirmedBy: ['mia'] })
        assert.equal(confirmed.members.length, 4)
        assert.deepEqual((await get('', 'alex')).accepted, confirmed.accepted)
        record.review = { reviewedBy: 'alex', action: 'apply', proposalStatus: finalStatus,
          acceptedVersion: confirmed.accepted.version, confirmedBy: confirmed.accepted.confirmedBy,
          groupSize: confirmed.members.length, acceptedMatchesPreview: true }
      } else {
        assert.equal(reviewAction, 'reject')
        assert.equal(record.preview.requestedEditsMet, 1)
        assert.equal(record.preview.departure, '2026-11-22T08:30:00+09:00')
        assert.equal(finalStatus, 'rejected')
        for (const member of members) assert.deepEqual((await get('', member)).accepted, before.accepted)
        assert.deepEqual(reviewed.pending, before.pending)
        record.review = { reviewedBy: 'alex', action: 'keep original', proposalStatus: finalStatus,
          acceptedVersion: reviewed.accepted.version, acceptedPlanUnchanged: true }
      }
    }
    return record
  } finally {
    await queue.stop()
    await app.close()
    db.close()
  }
}

const trials = []
for (const [label, replies, reviewAction] of [
  ['Complete response', [day3], 'apply'],
  ['Well-formed response omits the requested departure change', [removalOnly], 'reject'],
  ['Response moves a protected meetup, including after repair', [moveMeetup, moveMeetup]],
]) trials.push(await runTrial(label, replies, reviewAction))

console.log(JSON.stringify({ mode: 'synthetic OpenRouter HTTP replay', request: day3Request.request.instruction, trials }, null, 2))
