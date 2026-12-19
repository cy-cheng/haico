import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { ModelPort, PlaceFacts, Proposal, RoutesPort, TripView } from '@waymark/contracts'
import { localConfig } from '../config.js'
import { openDatabase, readTrip, saveTrip, seedDemo } from '../db/index.js'
import { buildServer } from '../http/server.js'
import { JobQueue } from '../jobs/queue.js'
import { openRouterFixtureModels, openRouterRefusal, replayFetch, type ReplayStep } from '../model/fixtures.js'
import { createOpenRouterModel } from '../model/openrouter.js'
import type { ProviderFetch } from '../model/provider.js'
import { seedReviewDemo } from '../review/seed-proposal.js'
import { answer, change, day3, day3Changes, day3Request, dadaocheng, dadaochengChanges, dadaochengClarify, dadaochengRequest } from './fixtures.js'
import { registerPlanner, type PlannerServices } from './handlers.js'
import { reactionsOf } from './prompt.js'

const root = '/api/v1/trips/taipei'
const headers = { authorization: 'Bearer member' }
const at = (date: string, time: string) => `${date}T${time}:00+08:00`

type Kit = ReturnType<typeof kit>

function kit(t: TestContext, options: { steps?: ReplayStep[]; model?: ModelPort } & Omit<PlannerServices, 'model'> = {}) {
  const db = openDatabase(':memory:')
  seedDemo(db)
  seedReviewDemo(db)
  const bodies: { messages: { content: any }[]; response_format: { json_schema: { name: string; strict: boolean } } }[] = []
  const replay = replayFetch(...options.steps ?? [])
  const fetch: ProviderFetch = (url, init) => {
    bodies.push(JSON.parse(String(init.body)))
    return replay(url, init)
  }
  const model = options.model ?? createOpenRouterModel({ fetch, models: openRouterFixtureModels })
  const queue = new JobQueue(db)
  registerPlanner(queue, { db, services: { model, facts: options.facts, routes: options.routes, search: options.search } })
  const built = buildServer(db, {
    config: localConfig({ devSessions: true }), queue,
    demoSessions: new Map([['member', { memberId: 'alex', expiresAt: Date.now() + 60_000 }], ['outsider', { memberId: 'guest', expiresAt: Date.now() + 60_000 }]]),
  })
  t.after(async () => { await queue.stop(); await built.app.close(); db.close() })
  const get = (path: string) => built.app.inject({ url: root + path, headers })
  const post = (payload: object, key: string, auth = headers) =>
    built.app.inject({ method: 'POST', url: root + '/commands', headers: { ...auth, 'idempotency-key': key }, payload })
  const view = async () => (await get('')).json<TripView>()
  async function start(payload: object, key: string) {
    const response = await post(payload, key)
    assert.equal(response.statusCode, 202, response.body)
    return response.json<{ jobId: string }>().jobId
  }
  const job = async (id: string) => (await get('/jobs/' + id)).json<{ id: string; status: string; result?: any; error?: any }>()
  async function run(payload: object, key: string) {
    const id = await start(payload, key)
    await queue.drain()
    return job(id)
  }
  const proposal = async (id: string) => (await get('/proposals/' + id)).json<Proposal>()
  // What the model was shown for call n: the JSON after the one-line preface.
  const shown = (call: number) => {
    const text = bodies[call].messages[1].content[0].text
    return { text, data: JSON.parse(text.slice(text.indexOf('\n') + 1).split('\nYour previous answer')[0]) as Record<string, any> }
  }
  return { db, queue, app: built.app, get, post, view, start, run, job, proposal, bodies, shown }
}

const hours = (open: string, close: string, date = '2026-11-21') =>
  ({ start: new Date(`${date}T${open}:00+08:00`).toISOString(), end: new Date(`${date}T${close}:00+08:00`).toISOString() })

// Bopiliao is open 06:00-18:00 on Day 2. Dihua Street's lookup fails, which means unknown.
const dadaochengFacts: PlannerServices['facts'] = async (placeId): Promise<PlaceFacts> => {
  if (placeId === 'ChIJ3bYX0KipQjQR6Q_UrbthM_8') return { placeId, openingIntervals: [hours('06:00', '18:00')] }
  if (placeId === 'ChIJeXELiROpQjQR1REJMdOO8Xo') throw new Error('Places timed out')
  return { placeId, openingIntervals: null }
}

test('scenario 2: choosing Dadaocheng yields a pending Day 2 afternoon preview and changes nothing until Apply', async t => {
  const api = kit(t, { steps: [dadaocheng], facts: dadaochengFacts })
  const before = await api.view()
  const jobId = await api.start(dadaochengRequest, 'dadaocheng')
  // The same Idempotency-Key is the same job, and it is not planned twice.
  assert.equal(await api.start(dadaochengRequest, 'dadaocheng'), jobId)
  await api.queue.drain()
  const done = await api.job(jobId)
  assert.equal(done.status, 'succeeded', JSON.stringify(done))
  assert.equal(done.result.kind, 'proposal')
  assert.equal(api.bodies.length, 1)

  const proposal = await api.proposal(done.result.proposalId)
  assert.equal(proposal.status, 'pending')
  assert.deepEqual(proposal.base, { planVersion: 1, memoryRevision: 4 })
  const original = before.accepted!.itinerary
  assert.deepEqual(proposal.preview.days[0], original.days[0])
  assert.deepEqual(proposal.preview.days[2], original.days[2])
  const afternoon = proposal.preview.days[1]
  assert.deepEqual(afternoon.stops.map(stop => stop.candidateId), ['tamsui', 'bopiliao', 'dihua'])
  assert.deepEqual(afternoon.stops[0], original.days[1].stops[0])
  assert.deepEqual(afternoon.stops.slice(1).map(stop => [stop.start, stop.end]), [
    [at('2026-11-21', '14:00'), at('2026-11-21', '14:40')], [at('2026-11-21', '15:00'), at('2026-11-21', '15:45')],
  ])
  assert.deepEqual(afternoon.stops.slice(1).map(stop => stop.sourceIds), [['ky1'], ['ky1']])
  // The two new stops get legs so Transport has something to show. Their time is unknown until a route is chosen.
  assert.deepEqual(afternoon.legs.map(leg => [leg.fromStopId, leg.toStopId, leg.minutes]),
    [[afternoon.stops[0].id, afternoon.stops[1].id, null], [afternoon.stops[1].id, afternoon.stops[2].id, null]])
  assert.deepEqual(proposal.differences.map(line => line.replace(/ \d\d:\d\d–\d\d:\d\d$/, '')), ['Day 2 · Add Bopiliao Historic Block', 'Day 2 · Add Dihua Street'])
  // The failed Dihua Street lookup is a warning, not a failure. One warning for the proposal names the places whose hours are unknown.
  assert.deepEqual(proposal.warnings, [{ code: 'HOURS_UNKNOWN', date: '2026-11-21',
    message: 'Opening hours are not known for Dihua Street on 2026-11-21. Check them before you go.' }])
  const sources = (await api.view()).memory.sources
  const request = sources.find(source => source.origin === 'app')!
  assert.deepEqual(request.url, null)
  assert.ok(proposal.sourceIds.includes('ky1') && proposal.sourceIds.includes(request.id))

  // Nothing but the pending preview changed: the accepted plan, the poll votes and the memory revision.
  const after = await api.view()
  assert.deepEqual(after.accepted, before.accepted)
  assert.deepEqual(after.memory.summaries, before.memory.summaries)
  assert.equal(after.memory.revision, 4)
  assert.deepEqual(after.pending.map(item => item.id), ['p7', proposal.id])

  // What the model was asked: strict structured output, the chosen option, the window and the opening hours.
  assert.deepEqual(api.bodies[0].response_format.json_schema, { ...api.bodies[0].response_format.json_schema, name: 'waymark_revise', strict: true })
  const { data } = api.shown(0)
  assert.equal(data.requestSourceId, request.id)
  assert.equal(data.answers[0].selectedOption.id, 'dadaocheng')
  assert.deepEqual(data.request.context.window, dadaochengRequest.request.context.window)
  assert.deepEqual(data.candidates.find((c: any) => c.id === 'bopiliao').openingHours, { '2026-11-21': ['06:00-18:00'] })
  assert.deepEqual(data.candidates.find((c: any) => c.id === 'dihua').openingHours, { '2026-11-21': null })
  assert.deepEqual(data.trip.utcOffsets, { '2026-11-21': '+08:00' })

  const applied = await api.post({ kind: 'decide', proposalId: proposal.id, action: 'apply' }, 'apply')
  assert.equal(applied.statusCode, 200)
  assert.equal(applied.json<TripView>().accepted?.version, 2)
  assert.deepEqual(applied.json<TripView>().accepted?.itinerary, proposal.preview)
})

test('scenario 2 from the app: an unanswered question comes back as options, and answering one gives the preview', async t => {
  const api = kit(t, { steps: [dadaochengClarify, dadaocheng], facts: dadaochengFacts })
  const asked = await api.run({ ...dadaochengRequest, request: { ...dadaochengRequest.request, context: { date: '2026-11-21', window: dadaochengRequest.request.context.window } } }, 'ask')
  assert.equal(asked.status, 'succeeded')
  assert.equal(asked.result.kind, 'clarify')
  assert.deepEqual(asked.result.options.map((option: any) => option.id), ['wharf', 'dadaocheng', 'rest'])
  assert.equal((await api.view()).pending.length, 1)

  // An option that is not one of the question's options, a job that asked nothing, and a missing job are all refused.
  for (const [payload, status, code] of [
    [{ kind: 'answer', jobId: asked.id, optionId: 'kinkakuji' }, 422, 'INVALID_INPUT'],
    [{ kind: 'answer', jobId: 'missing', optionId: 'dadaocheng' }, 404, 'NOT_FOUND'],
  ] as const) {
    const refused = await api.post(payload, 'bad-' + payload.jobId + payload.optionId)
    assert.equal(refused.statusCode, status)
    assert.equal(refused.json().error.code, code)
  }
  const picked = await api.run({ kind: 'answer', jobId: asked.id, optionId: 'dadaocheng' }, 'pick')
  assert.equal(picked.status, 'succeeded', JSON.stringify(picked))
  assert.notEqual(picked.id, asked.id)
  assert.deepEqual((await api.proposal(picked.result.proposalId)).preview.days[1].stops.map(stop => stop.candidateId), ['tamsui', 'bopiliao', 'dihua'])
  const { data } = api.shown(1)
  assert.equal(data.answers[0].selectedOption.label, 'Dadaocheng · Old-town stroll')
  assert.equal(data.request.context.date, '2026-11-21')
  // A job that succeeded with a proposal asked nothing to answer.
  const noQuestion = await api.post({ kind: 'answer', jobId: picked.id, optionId: 'dadaocheng' }, 'again')
  assert.equal(noQuestion.statusCode, 422)
  // A free-text answer is accepted when the question had no options to pick from.
  const text = await api.post({ kind: 'answer', jobId: asked.id, text: 'Something quiet near Dadaocheng' }, 'typed')
  assert.equal(text.statusCode, 202)
})

test('choosing "keep time free" after a clarifying question answers with the note and leaves no pending proposal', async t => {
  const kept = answer({ kind: 'patch', changes: [], sourceIds: ['ky1'],
    warnings: [{ code: 'KEPT_FREE', message: 'Day 2 from 13:15 to 17:30 stays free as you chose. Nothing was added.', stopId: null }] })
  const api = kit(t, { steps: [dadaochengClarify, kept] })
  const before = await api.view()
  const asked = await api.run({ ...dadaochengRequest, request: { ...dadaochengRequest.request, context: { date: '2026-11-21', window: dadaochengRequest.request.context.window } } }, 'ask')
  assert.equal(asked.result.kind, 'clarify')
  const picked = await api.run({ kind: 'answer', jobId: asked.id, optionId: 'rest' }, 'pick-free')
  assert.equal(picked.status, 'succeeded', JSON.stringify(picked))
  // No proposal is stored: the job's result is the model's note, and nothing is waiting for a decision.
  assert.deepEqual(picked.result, { kind: 'answer', notes: ['Day 2 from 13:15 to 17:30 stays free as you chose. Nothing was added.'] })
  const after = await api.view()
  assert.deepEqual(after.pending, before.pending, 'only the seeded proposal waits; nothing new')
  assert.deepEqual(after.accepted, before.accepted)
  // The note reaches the members through the shared chat, in the turn of this job.
  const chat = (await api.get('/chat')).json<{ entries: { kind: string; jobId?: string; notes?: string[] }[] }>().entries
  assert.deepEqual(chat.filter(entry => entry.jobId === picked.id && entry.kind === 'answer').map(entry => entry.notes),
    [['Day 2 from 13:15 to 17:30 stays free as you chose. Nothing was added.']])
  assert.ok(!chat.some(entry => entry.jobId === picked.id && entry.kind === 'proposal'))
  assert.equal(api.bodies.length, 2, 'accepted without a repair call')
  assert.match(String(api.bodies[1].messages[0].content), /A window or a day does not have to be filled/)
})

test('undoing a pending proposal back to the accepted plan supersedes it and answers with the note instead of storing an empty proposal', async t => {
  const replies: ((input: { text: string }) => unknown)[] = [
    () => dadaochengOutput(),
    input => {
      const data = JSON.parse(input.text.slice(input.text.indexOf('\n') + 1))
      const added = data.itinerary[1].stops.filter((stop: any) => ['bopiliao', 'dihua'].includes(stop.candidateId))
      return patchOutput(added.map((stop: any) => change({ kind: 'remove_stop', stopId: stop.id })), ['ky1'], [{ code: 'NOTE', message: 'Back to the accepted plan.', stopId: null }])
    },
  ]
  const model: ModelPort = { async generate(input) { return replies.shift()!(input) } }
  const api = kit(t, { model })
  const first = await api.run(dadaochengRequest, 'first')
  const earlier = await api.proposal(first.result.proposalId)
  const waiting = (await api.view()).pending.map(item => item.id)
  assert.ok(waiting.includes(earlier.id))
  const undo = await api.run({ kind: 'plan', base: earlier.base, replacesProposalId: earlier.id,
    request: { kind: 'revise', instruction: 'Never mind, leave Day 2 as it was', context: { date: '2026-11-21' } } }, 'undo')
  assert.equal(undo.status, 'succeeded', JSON.stringify(undo))
  assert.deepEqual(undo.result, { kind: 'answer', notes: ['Back to the accepted plan.'] })
  assert.deepEqual((await api.view()).pending.map(item => item.id), waiting.filter(id => id !== earlier.id))
  assert.equal((await api.proposal(earlier.id)).status, 'stale')
})

test('an answer that changes nothing without saying why is still repaired, then refused', async t => {
  const silent = answer({ kind: 'patch', changes: [], sourceIds: ['ky1'] })
  const api = kit(t, { steps: [silent, silent] })
  const done = await api.run(dadaochengRequest, 'silent')
  assert.equal(done.status, 'failed')
  assert.equal(done.error.code, 'UPSTREAM_UNAVAILABLE')
  assert.equal(api.bodies.length, 2)
  assert.match(api.shown(1).text, /send no changes and one warning that says what stays as it is and why/)
})

test('scenario 3: Day 3 starts at 11:00 without Chiang Kai-shek Memorial Hall, and Days 1 and 2, the split and the meetup stay', async t => {
  const api = kit(t, { steps: [day3] })
  const before = await api.view()
  const done = await api.run(day3Request, 'day3')
  assert.equal(done.status, 'succeeded', JSON.stringify(done))
  const proposal = await api.proposal(done.result.proposalId)
  const original = before.accepted!.itinerary
  assert.deepEqual(proposal.preview.days[0], original.days[0])
  assert.deepEqual(proposal.preview.days[1], original.days[1])
  const third = proposal.preview.days[2]
  assert.equal(third.departAt, '2026-11-22T11:00:00+08:00')
  assert.deepEqual(third.stops.map(stop => stop.id), ['sLunch', 'sMeet'])
  assert.deepEqual(third.split, original.days[2].split)
  assert.deepEqual(third.stops[1], original.days[2].stops[2])
  assert.deepEqual(third.split!.branches.map(branch => branch.memberIds), [['mia', 'yuki'], ['alex', 'ben']])
  // The same preview the seeded fixture proposal p7 holds, which is the review flow's reference for this change.
  assert.deepEqual(proposal.preview, (await api.proposal('p7')).preview)
  assert.match(proposal.differences.join('\n'), /Remove Chiang Kai-shek Memorial Hall/)
  // Chiang Kai-shek Memorial Hall returns to the drafts: it is still a candidate, and no longer a stop.
  const after = await api.view()
  assert.ok(after.memory.candidates.some(candidate => candidate.id === 'memorial' && candidate.state === 'resolved'))
  assert.ok(!JSON.stringify(proposal.preview).includes('"memorial"'))
  assert.deepEqual(after.accepted, before.accepted)
  // The model was told the rule about splits, and was shown the split.
  assert.match(String(api.bodies[0].messages[0].content), /Never change a split/)
  assert.equal(api.shown(0).data.itinerary[2].split.meetingStopId, 'sMeet')
})

test('a revise that moves the meetup is repaired once and then refused', async t => {
  const moved = answer({ kind: 'patch', sourceIds: ['m3'], changes: [change({ kind: 'retime', stopId: 'sMeet', start: at('2026-11-22', '17:00'), end: at('2026-11-22', '17:15') })] })
  const api = kit(t, { steps: [moved, moved] })
  const done = await api.run(day3Request, 'move-meetup')
  assert.equal(done.status, 'failed')
  assert.equal(done.error.code, 'UPSTREAM_UNAVAILABLE')
  assert.equal(api.bodies.length, 2)
  assert.match(api.shown(1).text, /Keep the split groups and the meetup exactly as they are/)
  assert.deepEqual((await api.view()).pending.map(item => item.id), ['p7'])
})

test('invalid model output is repaired once: the second call carries the errors and its answer is used', async t => {
  const overlapping = answer({ kind: 'patch', sourceIds: ['ky1'], changes: [
    change({ kind: 'add_stop', date: '2026-11-21', candidateId: 'bopiliao', start: at('2026-11-21', '12:30'), end: at('2026-11-21', '13:00') }),
    change({ kind: 'add_stop', date: '2026-11-21', candidateId: 'nowhere', start: at('2026-11-21', '15:00'), end: at('2026-11-21', '15:45') }),
  ] })
  const api = kit(t, { steps: [overlapping, dadaocheng] })
  const done = await api.run(dadaochengRequest, 'repair')
  assert.equal(done.status, 'succeeded', JSON.stringify(done))
  assert.equal(api.bodies.length, 2)
  const repair = api.shown(1).text
  assert.match(repair, /Your previous answer failed validation/)
  assert.match(repair, /candidate "nowhere", which is not a resolved candidate/)
  // The first answer is not in the proposal.
  const proposal = await api.proposal(done.result.proposalId)
  assert.equal(proposal.preview.days[1].stops[1].start, at('2026-11-21', '14:00'))
  assert.equal((await api.view()).pending.length, 2)
})

test('the window and the day are enforced, with the reason sent back for the repair', async t => {
  const outside = answer({ kind: 'patch', sourceIds: ['ky1'], changes: [
    change({ kind: 'add_stop', date: '2026-11-21', candidateId: 'bopiliao', start: at('2026-11-21', '17:00'), end: at('2026-11-21', '18:00') }),
    change({ kind: 'add_stop', date: '2026-11-22', candidateId: 'dihua', start: at('2026-11-22', '17:00'), end: at('2026-11-22', '17:30') }),
  ] })
  const api = kit(t, { steps: [outside, dadaocheng] })
  const done = await api.run(dadaochengRequest, 'window')
  assert.equal(done.status, 'succeeded')
  const repair = api.shown(1).text
  assert.match(repair, /Bopiliao Historic Block \(17:00–18:00\) is outside the requested window 13:15–17:30/)
  assert.match(repair, /2026-11-22 must stay as it is/)
})

test('a request that cannot be scheduled fails as INFEASIBLE with the concrete conflict, and stores no proposal', async t => {
  const lunchtime = { kind: 'plan', base: { planVersion: 1, memoryRevision: 4 },
    request: { kind: 'revise', instruction: 'Add Bopiliao at lunchtime', context: { date: '2026-11-21' } } }
  const overlapping = answer({ kind: 'patch', sourceIds: ['ky1'], changes: [
    change({ kind: 'add_stop', date: '2026-11-21', candidateId: 'bopiliao', start: at('2026-11-21', '12:30'), end: at('2026-11-21', '13:00') })] })
  const api = kit(t, { steps: [overlapping, overlapping] })
  const done = await api.run(lunchtime, 'lunch')
  assert.equal(done.status, 'failed')
  assert.equal(done.error.code, 'INFEASIBLE')
  assert.match(done.error.message, /Bopiliao Historic Block 12:30–13:00 starts before Tamsui Old Street 12:00–13:15 ends/)
  assert.equal(api.bodies.length, 2)
  assert.deepEqual((await api.view()).pending.map(item => item.id), ['p7'])

  // A closed place is a conflict too.
  const closed = kit(t, { steps: [dadaocheng, dadaocheng], facts: async placeId => ({ placeId, openingIntervals: placeId === 'ChIJ3bYX0KipQjQR6Q_UrbthM_8' ? [] : null }) })
  const shut = await closed.run(dadaochengRequest, 'closed')
  assert.equal(shut.error.code, 'INFEASIBLE')
  assert.match(shut.error.message, /Bopiliao Historic Block is closed on 2026-11-21/)

  // Hours that do not cover the stop name what they do cover.
  const early = kit(t, { steps: [dadaocheng, dadaocheng], facts: async placeId => ({ placeId, openingIntervals: placeId === 'ChIJ3bYX0KipQjQR6Q_UrbthM_8' ? [hours('09:00', '14:30')] : null }) })
  assert.match((await early.run(dadaochengRequest, 'early')).error.message, /Bopiliao Historic Block is open 09:00–14:30 on 2026-11-21, not 14:00–14:40/)

  // The model may also say so itself.
  const declined = kit(t, { steps: [answer({ kind: 'infeasible', reason: 'Day 2 has 4 hours 15 minutes free, not enough for Fisherman\'s Wharf and Dadaocheng.' })] })
  const told = await declined.run(dadaochengRequest, 'declined')
  assert.equal(told.error.code, 'INFEASIBLE')
  assert.equal(told.error.message, 'Day 2 has 4 hours 15 minutes free, not enough for Fisherman\'s Wharf and Dadaocheng.')
  assert.equal(declined.bodies.length, 1)
})

test('output that stays invalid, or a refusal, fails as UPSTREAM_UNAVAILABLE without leaking detail', async t => {
  const unknownPlace = answer({ kind: 'patch', sourceIds: ['ghost'], changes: [
    change({ kind: 'add_stop', date: '2026-11-21', candidateId: 'invented', start: at('2026-11-21', '14:00'), end: at('2026-11-21', '14:40') })] })
  const api = kit(t, { steps: [unknownPlace, unknownPlace] })
  const done = await api.run(dadaochengRequest, 'garbage')
  assert.equal(done.status, 'failed')
  assert.equal(done.error.code, 'UPSTREAM_UNAVAILABLE')
  assert.match(done.error.message, /did not return a valid plan/)
  assert.ok(!JSON.stringify(done).includes('invented'))
  const refused = kit(t, { steps: [openRouterRefusal] })
  const stopped = await refused.run(dadaochengRequest, 'refusal')
  assert.equal(stopped.error.code, 'UPSTREAM_UNAVAILABLE')
  assert.equal(refused.bodies.length, 1)
  assert.deepEqual((await refused.view()).pending.map(item => item.id), ['p7'])
})

test('a stale base is refused at the command, and a job that finds the trip changed fails as STALE_BASE', async t => {
  const api = kit(t, { steps: [dadaocheng] })
  const stale = await api.post({ ...dadaochengRequest, base: { planVersion: 1, memoryRevision: 3 } }, 'stale')
  assert.equal(stale.statusCode, 409)
  assert.equal(stale.json().error.code, 'STALE_BASE')
  assert.deepEqual(stale.json().error.current, { planVersion: 1, memoryRevision: 4 })
  assert.equal((await api.post({ ...dadaochengRequest, base: { planVersion: 2, memoryRevision: 4 } }, 'stale-2')).statusCode, 409)

  const jobId = await api.start(dadaochengRequest, 'queued')
  // While the job waits, Alex applies p7 and the accepted version moves on.
  assert.equal((await api.post({ kind: 'decide', proposalId: 'p7', action: 'apply' }, 'apply-p7')).statusCode, 200)
  await api.queue.drain()
  const failed = await api.job(jobId)
  assert.equal(failed.status, 'failed')
  assert.equal(failed.error.code, 'STALE_BASE')
  assert.deepEqual(failed.error.current, { planVersion: 2, memoryRevision: 4 })
  assert.equal(api.bodies.length, 0, 'a stale job must not spend a model call')
})

test('the model answers while the trip moves on: the commit checks the base again and writes nothing', async t => {
  let entered!: () => void
  const reached = new Promise<void>(resolve => { entered = resolve })
  let release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  const model: ModelPort = { async generate() { entered(); await gate; return dadaochengOutput() } }
  const api = kit(t, { model })
  const jobId = await api.start(dadaochengRequest, 'race')
  const draining = api.queue.drain()
  await reached
  // The job is waiting on the model. Another member applies the seeded proposal now.
  assert.equal((await api.post({ kind: 'decide', proposalId: 'p7', action: 'apply' }, 'apply-p7')).statusCode, 200)
  release()
  await draining
  const failed = await api.job(jobId)
  assert.equal(failed.status, 'failed')
  assert.equal(failed.error.code, 'STALE_BASE')
  assert.deepEqual(failed.error.current, { planVersion: 2, memoryRevision: 4 })
  assert.deepEqual((await api.view()).pending, [])
})

test('replacesProposalId: the edit starts from the earlier preview, the earlier one goes stale, and the diff is against the accepted plan', async t => {
  const calls: { text: string }[] = []
  const replies: ((input: { text: string }) => unknown)[] = [
    () => dadaochengOutput(),
    input => {
      const data = JSON.parse(input.text.slice(input.text.indexOf('\n') + 1))
      const bopiliao = data.itinerary[1].stops.find((stop: any) => stop.candidateId === 'bopiliao')
      return patchOutput([change({ kind: 'retime', stopId: bopiliao.id, start: at('2026-11-21', '14:10'), end: at('2026-11-21', '14:50') })], ['ky1'])
    },
  ]
  const model: ModelPort = { async generate(input) { calls.push(input); return replies.shift()!(input) } }
  const api = kit(t, { model })
  const first = await api.run(dadaochengRequest, 'first')
  assert.equal(first.status, 'succeeded', JSON.stringify(first))
  const earlier = await api.proposal(first.result.proposalId)

  const edit = { kind: 'plan', base: earlier.base, replacesProposalId: earlier.id,
    request: { kind: 'revise', instruction: 'Put Bopiliao later', context: { date: '2026-11-21' } } }
  const second = await api.run(edit, 'second')
  assert.equal(second.status, 'succeeded', JSON.stringify(second))
  assert.deepEqual(JSON.parse(calls[1].text.slice(calls[1].text.indexOf('\n') + 1)).editingProposal.id, earlier.id)
  const later = await api.proposal(second.result.proposalId)
  assert.equal(later.status, 'pending')
  assert.deepEqual(later.preview.days[1].stops.map(stop => [stop.candidateId, stop.start]), [
    ['tamsui', at('2026-11-21', '12:00')], ['bopiliao', at('2026-11-21', '14:10')], ['dihua', at('2026-11-21', '15:00')],
  ])
  assert.equal((await api.proposal(earlier.id)).status, 'stale')
  const view = await api.view()
  assert.deepEqual(view.pending.map(item => item.id), ['p7', later.id])
  // Both Dadaocheng additions are still listed, because the difference is against the accepted plan.
  assert.match(later.differences.join('\n'), /Day 2 · Add Bopiliao Historic Block 14:10–/)
  assert.match(later.differences.join('\n'), /Add Dihua Street/)
  // A proposal that is no longer pending cannot be edited again.
  const again = await api.post({ ...edit }, 'third')
  assert.equal(again.statusCode, 409)
  assert.equal(again.json().error.code, 'STALE_BASE')
})

function patchOutput(changes: object[], sourceIds: string[], warnings: object[] = []) {
  return { kind: 'patch', changes, days: [], question: null, options: [], reason: null, sourceIds, warnings }
}
function dadaochengOutput() {
  return patchOutput(dadaochengChanges, ['ky1'])
}

test('a first plan is drafted from nothing: Apply gives v1 with the split and the meetup', async t => {
  const stop = (candidateId: string, start: string, end: string, sourceIds: string[]) => ({ candidateId, start, end, sourceIds })
  const drafted = answer({ kind: 'drafted', sourceIds: ['m1', 'm2'], days: [
    { date: '2026-11-20', departAt: at('2026-11-20', '10:00'), stops: [stop('station', at('2026-11-20', '10:00'), at('2026-11-20', '10:15'), ['m2'])], split: null },
    { date: '2026-11-21', departAt: at('2026-11-21', '12:00'), stops: [stop('tamsui', at('2026-11-21', '12:00'), at('2026-11-21', '13:15'), ['m0', 'm1'])], split: null },
    { date: '2026-11-22', departAt: at('2026-11-22', '11:00'), stops: [
      stop('lunch', at('2026-11-22', '12:15'), at('2026-11-22', '12:45'), ['m2']), stop('station', at('2026-11-22', '16:00'), at('2026-11-22', '16:15'), ['m2'])],
    split: { afterIndex: 0, meetingIndex: 1, branches: [
      { memberIds: ['mia', 'yuki'], stops: [stop('taipei101', at('2026-11-22', '13:25'), at('2026-11-22', '14:30'), ['m2'])] },
      { memberIds: ['alex', 'ben'], stops: [stop('longshan', at('2026-11-22', '13:00'), at('2026-11-22', '14:00'), ['m2'])] }] } },
  ] })
  const api = kit(t, { steps: [drafted] })
  const empty = await api.view()
  empty.accepted = null
  empty.pending = []
  saveTrip(api.db, empty)
  const done = await api.run({ kind: 'plan', base: { planVersion: 0, memoryRevision: 4 }, request: { kind: 'draft', instruction: 'Plan the trip' } }, 'draft')
  assert.equal(done.status, 'succeeded', JSON.stringify(done))
  assert.equal(api.bodies[0].response_format.json_schema.name, 'waymark_draft')
  const proposal = await api.proposal(done.result.proposalId)
  assert.deepEqual(proposal.base, { planVersion: 0, memoryRevision: 4 })
  const third = proposal.preview.days[2]
  assert.equal(third.split!.meetingStopId, third.stops[1].id)
  assert.deepEqual(third.split!.branches[0].legs.map(leg => leg.toStopId), [third.split!.branches[0].stops[0].id, third.split!.meetingStopId])
  assert.equal(proposal.differences.filter(line => line.includes(' · Add ')).length, 6)
  const applied = await api.post({ kind: 'decide', proposalId: proposal.id, action: 'apply' }, 'apply-draft')
  assert.equal(applied.json<TripView>().accepted?.version, 1)
  assert.deepEqual(readTrip(api.db, 'taipei')!.accepted!.itinerary, proposal.preview)

  // A drafted plan with no days is not a plan.
  const missing = kit(t, { steps: [answer({ kind: 'drafted', days: [] }), answer({ kind: 'drafted', days: [] })] })
  const none = await missing.run({ kind: 'plan', base: { planVersion: 1, memoryRevision: 4 }, request: { kind: 'draft' } }, 'nothing')
  assert.equal(none.error.code, 'UPSTREAM_UNAVAILABLE')
})

test('a revise needs an itinerary to revise', async t => {
  const api = kit(t, { steps: [] })
  const empty = await api.view()
  empty.accepted = null
  empty.pending = []
  saveTrip(api.db, empty)
  const done = await api.run({ kind: 'plan', base: { planVersion: 0, memoryRevision: 4 }, request: { kind: 'revise', instruction: 'Shorter days' } }, 'nothing-to-revise')
  assert.equal(done.error.code, 'INFEASIBLE')
  assert.equal(api.bodies.length, 0)
})

test('travel times from Routes are written to the new legs when they fit, and warned about when they do not', async t => {
  const calls: unknown[][] = []
  const routes = (minutes: number): RoutesPort => ({ async options(...args) {
    calls.push(args)
    return [{ id: 'x', minutes: minutes + 10, fare: null, transfers: null, steps: [] }, { id: 'y', minutes, fare: null, transfers: 0, steps: [] }]
  } })
  const fits = kit(t, { steps: [dadaocheng], routes: routes(15) })
  const done = await fits.run(dadaochengRequest, 'fits')
  const proposal = await fits.proposal(done.result.proposalId)
  // Tamsui ends 13:15 and Bopiliao starts 14:00; Bopiliao ends 14:40 and Dihua Street starts 15:00 (a 20 minute gap).
  assert.deepEqual(proposal.preview.days[1].legs.map(leg => leg.minutes), [15, 15])
  assert.deepEqual(calls[0], ['ChIJkf3MYFilQjQRxSE-z1AbDKQ', 'ChIJ3bYX0KipQjQR6Q_UrbthM_8', at('2026-11-21', '13:15'), ['rail', 'bus', 'walk']])
  assert.deepEqual(proposal.warnings, [])

  const tight = kit(t, { steps: [dadaocheng], routes: routes(30) })
  const late = await tight.run(dadaochengRequest, 'tight')
  const squeezed = await tight.proposal(late.result.proposalId)
  assert.deepEqual(squeezed.preview.days[1].legs.map(leg => leg.minutes), [30, null])
  assert.deepEqual(squeezed.warnings.map(warning => warning.code), ['TRAVEL_TIGHT'])
  assert.match(squeezed.warnings[0].message, /Bopiliao Historic Block to Dihua Street takes about 30 min, but 20 min are planned/)

  const down = kit(t, { steps: [dadaocheng], routes: { async options() { throw new Error('Routes down') } } })
  const still = await down.run(dadaochengRequest, 'down')
  assert.equal(still.status, 'succeeded')
})

test('a long walk that is the only answer is never a TRAVEL_TIGHT warning, and a typical-week estimate says so', async t => {
  const walk = (minutes: number): RoutesPort => ({ async options() {
    return [{ id: 'w', minutes, fare: null, transfers: null, steps: [{ mode: 'walk', label: 'Walk', minutes }] }]
  } })
  // Transit was asked for and is missing from the answer: a 45 minute walk is not the travel time, so the leg stays unknown and nothing is warned.
  const long = kit(t, { steps: [dadaocheng], routes: walk(45) })
  const proposal = await long.proposal((await long.run(dadaochengRequest, 'long-walk')).result.proposalId)
  assert.deepEqual(proposal.preview.days[1].legs.map(leg => leg.minutes), [null, null])
  assert.deepEqual(proposal.warnings, [])
  // A short walk is still believed (20 min fits the 20 min gap, 25 min does not).
  const short = kit(t, { steps: [dadaocheng], routes: walk(25) })
  const tight = await short.proposal((await short.run(dadaochengRequest, 'short-walk')).result.proposalId)
  assert.deepEqual(tight.warnings.map(warning => warning.code), ['TRAVEL_TIGHT'])
  assert.doesNotMatch(tight.warnings[0].message, /typical-week/)

  const estimate: RoutesPort = { async options() {
    return [{ id: 't', minutes: 30, fare: null, transfers: 0, estimated: true, steps: [{ mode: 'rail', label: 'Train', minutes: 30 }] }]
  } }
  const week = kit(t, { steps: [dadaocheng], routes: estimate })
  const guessed = await week.proposal((await week.run(dadaochengRequest, 'typical-week')).result.proposalId)
  assert.match(guessed.warnings[0].message, /Bopiliao Historic Block to Dihua Street takes about 30 min \(typical-week estimate\), but 20 min are planned/)
})

test('a travel time read from the web sets the minutes, adds one TRAVEL_ESTIMATED warning, and says so in a tight leg', async t => {
  const web = (minutes: number): RoutesPort => ({ async options() {
    return [
      { id: 'w', minutes: 40, fare: null, transfers: null, steps: [{ mode: 'walk', label: 'Walk', minutes: 40 }] },
      { id: 'w-1', minutes, fare: null, transfers: 0, estimated: true, basis: 'web', sources: [{ title: 'JR West', url: 'https://www.westjr.co.jp/' }],
        steps: [{ mode: 'rail', label: 'JR Nara Line: Kyoto to Inari', minutes }] },
    ]
  } })
  // 15 minutes fits the 20 minute gap: the leg gets its minutes (a 40 minute walk beside it is not mistaken for the only answer), and the note counts the legs.
  const fits = kit(t, { steps: [dadaocheng], routes: web(15) })
  const proposal = await fits.proposal((await fits.run(dadaochengRequest, 'web-fits')).result.proposalId)
  assert.deepEqual(proposal.preview.days[1].legs.map(leg => leg.minutes), [15, 15])
  assert.deepEqual(proposal.warnings.map(warning => warning.code), ['TRAVEL_ESTIMATED'])
  assert.equal(proposal.warnings[0].message, '2 travel times are rough estimates from web sources, because Google has no transit data for this area. Check them before you go.')
  // 30 minutes does not fit: a TRAVEL_TIGHT with the web wording, then the note for the same legs.
  const tight = kit(t, { steps: [dadaocheng], routes: web(30) })
  const squeezed = await tight.proposal((await tight.run(dadaochengRequest, 'web-tight')).result.proposalId)
  assert.deepEqual(squeezed.warnings.map(warning => warning.code), ['TRAVEL_TIGHT', 'TRAVEL_ESTIMATED'])
  assert.match(squeezed.warnings[0].message, /takes about 30 min \(rough estimate from web sources\), but 20 min are planned/)
  assert.doesNotMatch(squeezed.warnings[0].message, /typical-week/)
})

test('hours that are not known are one warning for the proposal, and hours from the usual week say so in a conflict', async t => {
  const none = kit(t, { steps: [dadaocheng], facts: async placeId => ({ placeId, openingIntervals: null }) })
  const proposal = await none.proposal((await none.run(dadaochengRequest, 'all-unknown')).result.proposalId)
  assert.deepEqual(proposal.warnings, [{ code: 'HOURS_UNKNOWN', date: '2026-11-21',
    message: 'Opening hours are not known for Bopiliao Historic Block and Dihua Street on 2026-11-21. Check them before you go.' }])

  const usual = kit(t, { steps: [dadaocheng, dadaocheng], facts: async placeId => ({ placeId, regularHours: true,
    openingIntervals: placeId === 'ChIJ3bYX0KipQjQR6Q_UrbthM_8' ? [hours('09:00', '14:30')] : null }) })
  assert.match((await usual.run(dadaochengRequest, 'usual')).error.message,
    /Bopiliao Historic Block is open 09:00–14:30 on 2026-11-21 \(usual weekly hours; holidays may differ\), not 14:00–14:40/)
})

test('the context is checked before a job exists, and only trip members can plan', async t => {
  const api = kit(t, { steps: [] })
  const context = (value: object) => ({ ...dadaochengRequest, request: { ...dadaochengRequest.request, context: value } })
  const window = dadaochengRequest.request.context.window
  for (const [name, payload] of [
    ['date outside the trip', context({ date: '2026-12-25' })],
    ['window on another day', context({ date: '2026-11-21', window: { start: at('2026-11-22', '13:00'), end: at('2026-11-22', '14:00') } })],
    ['window that ends first', context({ date: '2026-11-21', window: { start: window.end, end: window.start } })],
    ['option of another poll', context({ date: '2026-11-21', selectedOption: { summaryId: 'sum2', pollId: 'poll9', optionId: 'dadaocheng' } })],
    ['unknown option', context({ date: '2026-11-21', selectedOption: { summaryId: 'sum2', pollId: 'poll2', optionId: 'kinkakuji' } })],
  ] as const) {
    const response = await api.post(payload, name)
    assert.equal(response.statusCode, 422, name)
    assert.equal(response.json().error.code, 'INVALID_INPUT', name)
  }
  assert.equal(api.queue.get('taipei', 'none'), null)
  assert.equal((await api.view()).memory.sources.filter(source => source.origin === 'app').length, 0)
  const outsider = await api.post(dadaochengRequest, 'outsider', { authorization: 'Bearer outsider' })
  assert.equal(outsider.statusCode, 403)
})

test('the model sees who voted what on each candidate by name, and is told what votes mean and which language to write', async t => {
  const api = kit(t, { steps: [answer({ kind: 'drafted', days: [] }), answer({ kind: 'drafted', days: [] })] })
  await api.run({ kind: 'plan', base: { planVersion: 1, memoryRevision: 4 }, request: { kind: 'draft' } }, 'votes')
  const candidates = api.shown(0).data.candidates as { id: string; votes: Record<string, string[]> }[]
  assert.deepEqual(candidates.find(candidate => candidate.id === 'wharf')!.votes, { mustGo: ['Mia', 'Alex'], want: ['Ben'] })
  assert.deepEqual(candidates.find(candidate => candidate.id === 'station')!.votes, {})
  const system = String(api.bodies[0].messages[0].content)
  assert.match(system, /mustGo \(must go\), want \(want to go\), noOpinion or skip/)
  assert.match(system, /Never schedule a place that any member put under skip/)
  assert.match(system, /in exactly the language named by "language" in the input/)
  assert.equal(api.shown(0).data.language, 'English')
  assert.deepEqual(api.shown(0).data.trip.days[0], { day: 1, label: 'Day 1 · Fri 2026-11-20', date: '2026-11-20', start: { place: 'Ximending hotel' }, end: { place: 'Ximending hotel' } })
  assert.equal(api.shown(0).data.itinerary[2].label, 'Day 3 · Sun 2026-11-22')
  assert.deepEqual(reactionsOf([{ memberId: 'mia', value: 'cross' }, { memberId: 'ghost', value: 'minus' }], [{ id: 'mia', name: 'Mia' }]),
    { skip: ['Mia'], noOpinion: ['ghost'] })
})

test('a member can ask the planner to take places off the shortlist and put others on it, without a new version', async t => {
  // The user study: a place the group dropped and city names stayed on the list, and the planner could only say to skip them by hand.
  const nara = { id: 'g-naramachi', name: '奈良町', coordinates: { lat: 34.677, lng: 135.83 }, city: 'Nara', primaryType: 'tourist_attraction' }
  const api = kit(t, {
    steps: [answer({ kind: 'patch', changes: [], sourceIds: [], warnings: [
      { code: 'LIST_REMOVE', message: 'Bopiliao', stopId: 'bopiliao' }, { code: 'LIST_ADD', message: '奈良町', stopId: null }] })],
    search: async query => query === '奈良町' ? [nara] : [],
  })
  const before = await api.view()
  const done = await api.run({ kind: 'plan', base: { planVersion: 1, memoryRevision: 4 },
    request: { kind: 'revise', instruction: '把剝皮寮從清單刪掉，然後把奈良町加進清單' } }, 'list-1')
  assert.equal(done.status, 'succeeded', JSON.stringify(done))
  assert.equal(done.result.kind, 'answer', 'only the list changed: no proposal')
  assert.equal(done.result.title, 'Shortlist updated')
  // The demo trip's chat is in English, so the note is too.
  assert.equal(done.result.notes[0], 'Took Bopiliao Historic Block off the shortlist. Added 奈良町 to the shortlist.')
  const after = await api.view()
  assert.equal(after.memory.candidates.find(item => item.id === 'bopiliao')?.state, 'excluded')
  assert.ok(after.memory.candidates.some(item => item.place?.id === 'g-naramachi' && item.state === 'resolved'))
  assert.equal(after.memory.revision, before.memory.revision + 1)
  assert.equal(after.accepted?.version, before.accepted?.version)
})

test('a plan that had to trade something off carries plan B, and the proposal stays appliable after a shortlist change', async t => {
  const api = kit(t, { steps: [answer({ kind: 'patch', changes: day3Changes, sourceIds: ['m3'], warnings: [
    { code: 'LIST_REMOVE', message: 'Bopiliao', stopId: 'bopiliao' }, { code: 'PLAN_B', message: '第三天十一點出發，但保留中正紀念堂', stopId: '保留中正紀念堂' }] })] })
  const done = await api.run(day3Request, 'plan-b')
  assert.equal(done.status, 'succeeded', JSON.stringify(done))
  const proposal = await api.proposal(done.result.proposalId)
  assert.deepEqual(proposal.alternative, { label: '保留中正紀念堂', instruction: '第三天十一點出發，但保留中正紀念堂' })
  assert.ok(proposal.warnings.some(warning => warning.code === 'LIST_CHANGED'))
  assert.ok(!proposal.warnings.some(warning => ['PLAN_B', 'LIST_REMOVE'].includes(warning.code)), 'the carrier codes are not shown as warnings')
  const view = await api.view()
  assert.equal(proposal.base.memoryRevision, view.memory.revision, 'based on the list as it is now')
})
