import assert from 'node:assert/strict'
import test from 'node:test'
import type { JobRef, TripView } from '@waymark/contracts'
import { createDemoClient } from '../../platform/demo'

const base = (view: TripView) => ({ planVersion: view.accepted?.version ?? 0, memoryRevision: view.memory.revision })

async function outcome(client: ReturnType<typeof createDemoClient>, ref: JobRef) {
  const job = await client.job('taipei', ref.jobId)
  assert.equal(job.status, 'succeeded')
  return job.status === 'succeeded' ? job.result : null
}

test('"Plan our 3 days" drafts all days without touching the accepted itinerary', async () => {
  const client = createDemoClient()
  const before = await client.view('taipei')
  const result = await outcome(client, await client.command('taipei', {
    kind: 'plan', base: base(before), request: { kind: 'draft', instruction: 'Plan our 3 days' },
  }, 'draft-1'))
  assert.equal(result?.kind, 'proposal')
  const draft = await client.proposal('taipei', result?.kind === 'proposal' ? result.proposalId : '')
  assert.equal(draft.preview.days.length, 3)
  assert.deepEqual((await client.view('taipei')).accepted, before.accepted)
})

test('Day 2 afternoon asks A/B/C; a second pick replaces the first pending proposal', async () => {
  const client = createDemoClient()
  const view = await client.view('taipei')
  const context = { date: '2026-11-21', window: { start: '2026-11-21T13:15:00+08:00', end: '2026-11-21T17:30:00+08:00' } }
  const ask = await client.command('taipei', { kind: 'plan', base: base(view), request: { kind: 'revise', instruction: 'Day 2 afternoon', context } }, 'ask-1')
  const clarify = await outcome(client, ask)
  assert.equal(clarify?.kind, 'clarify')
  const first = await outcome(client, await client.command('taipei', { kind: 'answer', jobId: ask.jobId, optionId: 'dadaocheng' }, 'answer-1'))
  const firstId = first?.kind === 'proposal' ? first.proposalId : ''
  const second = await outcome(client, await client.command('taipei', {
    kind: 'plan', base: base(view), request: { kind: 'revise', instruction: 'Switch to Fisherman\'s Wharf instead.', context }, replacesProposalId: firstId,
  }, 'repick-1'))
  const secondId = second?.kind === 'proposal' ? second.proposalId : ''
  const pending = (await client.view('taipei')).pending.map((proposal) => proposal.id)
  assert.ok(pending.includes(secondId))
  assert.ok(!pending.includes(firstId))
  const preview = await client.proposal('taipei', secondId)
  assert.ok(preview.preview.days[1].stops.some((stop) => stop.candidateId === 'wharf'))
  assert.ok(!preview.preview.days[1].stops.some((stop) => stop.candidateId === 'bopiliao'))
})

test('summary notes can be edited in the demo', async () => {
  const client = createDemoClient()
  const view = await client.view('taipei')
  const next = await client.command('taipei', {
    kind: 'edit_memory', memoryRevision: view.memory.revision, edit: { kind: 'edit_note', summaryId: 'sum2', noteId: 'n1', text: 'Lunch at Tamsui Old Street at noon.' },
  }, 'note-1')
  assert.equal(next.memory.summaries[0].notes[0].text, 'Lunch at Tamsui Old Street at noon.')
})

test('the scripted afternoon flow plans the day the request names, not always Day 2', async () => {
  const client = createDemoClient()
  const view = await client.view('taipei')
  const context = { date: '2026-11-20', window: { start: '2026-11-20T10:15:00+08:00', end: '2026-11-20T17:30:00+08:00' } }
  const ask = await client.command('taipei', { kind: 'plan', base: base(view), request: { kind: 'revise', instruction: 'Fill Day 1 10:15–17:30', context } }, 'ask-d1')
  const clarify = await outcome(client, ask)
  assert.equal(clarify?.kind === 'clarify' && clarify.question, 'How should we spend Day 1 from 10:15 to 17:30?')
  // The answer (which carries no context of its own) lands on the day that was asked about.
  const answer = await outcome(client, await client.command('taipei', { kind: 'answer', jobId: ask.jobId, optionId: 'wharf' }, 'answer-d1'))
  const preview = await client.proposal('taipei', answer?.kind === 'proposal' ? answer.proposalId : '')
  assert.ok(preview.preview.days[0].stops.some((stop) => stop.candidateId === 'wharf'))
  assert.ok(!preview.preview.days[1].stops.some((stop) => stop.candidateId === 'wharf'))
  assert.ok(preview.differences.every((line) => line.startsWith('Day 1')))
})
