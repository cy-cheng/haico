import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createOpenRouterModel, generateValidated, sumAttempts, transientRetry } from './index.js'
import type { ProviderAttempt } from './index.js'
import { createGooglePlaces } from '../places/index.js'
import {
  openRouterFixtureModels, openRouterInvalidMentions, openRouterRefusal, openRouterTamsuiExtraction, replayFetch,
} from './fixtures.js'
import { tamsuiSearch } from '../places/fixtures.js'

const input = { task: 'extract' as const, instruction: 'Extract places.', text: 'm1', jsonSchema: { type: 'object' } }
const tamsui = { mentions: [{ label: 'Tamsui Old Street', city: 'New Taipei', sourceIds: ['m1', 'ky1'] }] }
const noSleep = async () => { throw new Error('must not wait') }

type Failure = Error | number

// A fetch that fails the given ways in order, one per call, then answers with `success`. Counts its calls.
function flaky(success: ReturnType<typeof replayFetch>, ...failures: Failure[]) {
  const calls = { count: 0 }
  const fetch = async (url: string, init: RequestInit) => {
    const failure = failures[calls.count++]
    if (failure === undefined) return success(url, init)
    if (typeof failure === 'number') return Response.json({ error: { code: failure, message: 'upstream' } }, { status: failure })
    throw failure
  }
  return { fetch, calls }
}

const reset = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } })
const slow = () => new DOMException('too slow', 'TimeoutError')

test('the real adapters retry twice, after 0.5 s and 1.5 s', () => {
  assert.deepEqual(transientRetry.delaysMs, [500, 1500])
})

test('OpenRouter retries transport failures and 5xx/429 with 0.5 s then 1.5 s, and records every try', async () => {
  const delays: number[] = []
  const attempts: ProviderAttempt[] = []
  const { fetch, calls } = flaky(replayFetch(openRouterTamsuiExtraction), reset(), 503)
  const model = createOpenRouterModel({ models: openRouterFixtureModels, fetch, observe: attempt => { attempts.push(attempt) },
    retry: { delaysMs: [500, 1500], sleep: async ms => { delays.push(ms) } } })
  assert.deepEqual(await model.generate(input), tamsui)
  assert.deepEqual(delays, [500, 1500])
  assert.equal(calls.count, 3)
  assert.deepEqual(attempts.map(attempt => attempt.status === 'failed' ? attempt.reason : 'ok'), ['transport', 'http', 'ok'])
  const totals = sumAttempts(attempts)
  assert.deepEqual([totals.attempts, totals.failedAttempts], [3, 2], 'each try counts as one attempt')
})

test('every listed status is retried: 429, 502, 503 and 504', async () => {
  for (const status of [429, 502, 503, 504]) {
    const { fetch, calls } = flaky(replayFetch(openRouterTamsuiExtraction), status)
    const model = createOpenRouterModel({ models: openRouterFixtureModels, fetch, retry: { delaysMs: [0], sleep: async () => {} } })
    assert.deepEqual(await model.generate(input), tamsui, String(status))
    assert.equal(calls.count, 2)
  }
})

test('OpenRouter gives up after two retries and rethrows the last failure', async () => {
  const delays: number[] = []
  const { fetch, calls } = flaky(replayFetch(openRouterTamsuiExtraction), slow(), reset(), slow(), slow())
  const model = createOpenRouterModel({ models: openRouterFixtureModels, fetch,
    retry: { delaysMs: [500, 1500], sleep: async ms => { delays.push(ms) } } })
  await assert.rejects(model.generate(input), { reason: 'timeout' })
  assert.equal(calls.count, 3, 'one try and two retries')
  assert.deepEqual(delays, [500, 1500])
})

test('OpenRouter does not retry 4xx, refusals or invalid output, and does not retry when retry is off', async () => {
  for (const status of [400, 401, 404, 422]) {
    const { fetch, calls } = flaky(replayFetch(openRouterTamsuiExtraction), status, status)
    const model = createOpenRouterModel({ models: openRouterFixtureModels, fetch, retry: { delaysMs: [500, 1500], sleep: noSleep } })
    await assert.rejects(model.generate(input), { reason: 'http', httpStatus: status })
    assert.equal(calls.count, 1, String(status))
  }
  const refused = flaky(replayFetch(openRouterRefusal, openRouterRefusal))
  await assert.rejects(createOpenRouterModel({ models: openRouterFixtureModels, fetch: refused.fetch, retry: { delaysMs: [500], sleep: noSleep } }).generate(input),
    { reason: 'refused' })
  assert.equal(refused.calls.count, 1)

  // Invalid output is the repair loop's job: it makes one repair call, not retries with a delay.
  const invalid = flaky(replayFetch(openRouterInvalidMentions, openRouterTamsuiExtraction))
  const model = createOpenRouterModel({ models: openRouterFixtureModels, fetch: invalid.fetch, retry: { delaysMs: [500, 1500], sleep: noSleep } })
  const repaired = await generateValidated({ model, input, validate: output => ({ ok: true, value: output }), retryDelayMs: 0 })
  assert.equal(repaired.retries, 0)
  assert.equal(invalid.calls.count, 1)

  const off = flaky(replayFetch(openRouterTamsuiExtraction), reset(), reset())
  await assert.rejects(createOpenRouterModel({ models: openRouterFixtureModels, fetch: off.fetch }).generate(input), { reason: 'transport' })
  assert.equal(off.calls.count, 1)
})

test('the retry budget keeps a slow failing call bounded', async () => {
  const delays: number[] = []
  const { fetch, calls } = flaky(replayFetch(openRouterTamsuiExtraction), reset(), reset(), reset())
  const model = createOpenRouterModel({ models: openRouterFixtureModels, fetch,
    retry: { delaysMs: [500, 1500], maxTotalMs: 1000, sleep: async ms => { delays.push(ms) } } })
  await assert.rejects(model.generate(input), { reason: 'transport' })
  assert.deepEqual([calls.count, delays], [2, [500]], 'a 1.5 s wait would end past the 1 s budget, so only the first retry runs')
})

test('Google Places retries a reset or timeout on search and records each try, but not a 400', async () => {
  const delays: number[] = []
  const attempts: ProviderAttempt[] = []
  const retry = { delaysMs: [500, 1500], sleep: async (ms: number) => { delays.push(ms) } }
  const { fetch, calls } = flaky(replayFetch(tamsuiSearch), reset(), slow())
  const places = createGooglePlaces({ fetch, retry, observe: attempt => { attempts.push(attempt) } })
  assert.equal((await places.searchPlaces('t', 'Tamsui Old Street')).length, 1)
  assert.equal(calls.count, 3)
  assert.deepEqual(delays, [500, 1500])
  assert.deepEqual(attempts.map(attempt => attempt.status === 'failed' ? attempt.reason : 'ok'), ['transport', 'timeout', 'ok'])
  assert.ok(attempts.every(attempt => attempt.provider === 'google_places' && attempt.operation === 'search'))

  const bad = flaky(replayFetch(tamsuiSearch), 400, 400)
  await assert.rejects(createGooglePlaces({ fetch: bad.fetch, retry: { delaysMs: [500], sleep: noSleep } }).searchPlaces('t', 'x'), { httpStatus: 400 })
  assert.equal(bad.calls.count, 1)

  const down = flaky(replayFetch(tamsuiSearch), 503, 503, 503, 503)
  await assert.rejects(createGooglePlaces({ fetch: down.fetch, retry: { delaysMs: [0, 0], sleep: async () => {} } }).searchPlaces('t', 'x'), { httpStatus: 503 })
  assert.equal(down.calls.count, 3)
})

test('Google Places retries a facts lookup too', async () => {
  const hours = replayFetch({ url: 'https://places.googleapis.com/v1/places/cafe', method: 'GET', body: { id: 'cafe' } })
  const { fetch, calls } = flaky(hours, reset())
  const places = createGooglePlaces({ fetch, retry: { delaysMs: [0], sleep: async () => {} } })
  assert.equal((await places.facts('cafe', '2026-11-21', 'Asia/Taipei')).placeId, 'cafe')
  assert.equal(calls.count, 2)
})
