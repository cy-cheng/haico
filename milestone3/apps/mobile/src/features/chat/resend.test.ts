import assert from 'node:assert/strict'
import test from 'node:test'
import type { PlanRequest } from '@waymark/contracts'
import { RequestError } from '../../platform/api'
import { baseOf, isStaleBase, replacesOn, sendOnLatest } from './resend'

type V = { pending: { id: string }[]; version: number }
const stale = () => new RequestError(409, { code: 'STALE_BASE', message: 'Refresh this trip and review the new version' })
const draft: PlanRequest = { kind: 'draft', instruction: 'Plan our 3 days' }

function run(request: PlanRequest, outcomes: (boolean | Error)[], latest: V = { pending: [], version: 2 }) {
  const sent: { version: number; replaces: string | undefined }[] = []
  let error: unknown = null
  let reloads = 0
  const result = sendOnLatest<V>({
    view: { pending: [{ id: 'p1' }], version: 1 }, replaces: 'p1', request,
    send: async (view, replaces) => {
      sent.push({ version: view.version, replaces })
      const outcome = outcomes[sent.length - 1]
      if (outcome instanceof Error) { error = outcome; return false }
      return outcome
    },
    error: () => error, reload: async () => { reloads += 1; return latest },
  })
  return { result, sent, reloads: () => reloads }
}

test('a plan request refused as STALE_BASE is sent again once on the reloaded trip', async () => {
  const attempt = run(draft, [stale(), true])
  assert.equal(await attempt.result, true)
  assert.deepEqual(attempt.sent, [{ version: 1, replaces: 'p1' }, { version: 2, replaces: undefined }])
  assert.equal(attempt.reloads(), 1)
})

test('a second STALE_BASE is not tried again, so the caller can keep the text and show the error', async () => {
  const attempt = run(draft, [stale(), stale(), true])
  assert.equal(await attempt.result, false)
  assert.equal(attempt.sent.length, 2)
})

test('other failures, a manual edit and a request that worked are not sent again', async () => {
  const other = run(draft, [new RequestError(422, { code: 'INFEASIBLE', message: 'no' }), true])
  assert.equal(await other.result, false)
  assert.equal(other.sent.length, 1)
  const manual = run({ kind: 'manual', changes: [{ kind: 'remove_stop', stopId: 's1' }] }, [stale(), true])
  assert.equal(await manual.result, false)
  assert.equal(manual.sent.length, 1)
  const fine = run(draft, [true])
  assert.equal(await fine.result, true)
  assert.equal(fine.reloads(), 0)
})

test('the replaced proposal is kept only while it is still pending on the latest trip', async () => {
  const kept = run(draft, [stale(), true], { pending: [{ id: 'p1' }], version: 2 })
  await kept.result
  assert.equal(kept.sent[1].replaces, 'p1')
  assert.equal(replacesOn({ pending: [] }, 'p1'), undefined)
  assert.equal(replacesOn({ pending: [{ id: 'p1' }] } as never, undefined), undefined)
})

test('only 409 STALE_BASE counts as stale, and the base comes from the loaded trip', () => {
  assert.equal(isStaleBase(stale()), true)
  assert.equal(isStaleBase(new RequestError(409, { code: 'KEY_REUSED', message: 'x' })), false)
  assert.equal(isStaleBase(new Error('STALE_BASE')), false)
  assert.deepEqual(baseOf({ accepted: { version: 3 }, memory: { revision: 7 } } as never), { planVersion: 3, memoryRevision: 7 })
  assert.deepEqual(baseOf({ accepted: null, memory: { revision: 0 } } as never), { planVersion: 0, memoryRevision: 0 })
})
