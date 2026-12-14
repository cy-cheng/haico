import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createAnthropicModel, createOpenRouterModel, createWhisperTranscription, generateValidated, OPENAI_TRANSCRIPTIONS_URL,
  ProviderError, sumAttempts,
} from './index.js'
import type { ProviderAttempt, Validator } from './index.js'
import {
  fixtureModels, tamsuiExtraction, openAiTranscript, openRouterFixtureModels, openRouterInvalidMentions,
  openRouterTamsuiExtraction, openRouterNoCost, openRouterRateLimited, openRouterRefusal, openRouterReply,
  openRouterRepairedMentions, openRouterTranscript, replayFetch, replayOpenRouter, waveSample,
} from './fixtures.js'

const schema = {
  type: 'object',
  properties: { mentions: { type: 'array', items: {
    type: 'object', properties: { label: { type: 'string' }, city: { type: ['string', 'null'] },
      sourceIds: { type: 'array', items: { type: 'string' } } }, required: ['label', 'city', 'sourceIds'],
    additionalProperties: false,
  } } },
  required: ['mentions'],
  additionalProperties: false,
}
const input = { task: 'extract' as const, instruction: 'Extract places with source IDs.',
  text: 'm1 and ky1 mention Tamsui Old Street.', jsonSchema: schema }

type Mentions = { mentions: { label: string; sourceIds: string[] }[] }
const validateMentions: Validator<Mentions> = output => {
  const mentions = (output as { mentions?: unknown } | null)?.mentions
  if (!Array.isArray(mentions)) return { ok: false, errors: ['mentions must be an array'] }
  const errors = mentions.flatMap((mention: { sourceIds?: unknown }, index) =>
    Array.isArray(mention.sourceIds) ? [] : [`mentions[${index}].sourceIds must be an array`])
  return errors.length > 0 ? { ok: false, errors } : { ok: true, value: output as Mentions }
}
const tamsui = { mentions: [{ label: 'Tamsui Old Street', city: 'New Taipei', sourceIds: ['m1', 'ky1'] }] }

function adapter(...steps: Parameters<typeof replayFetch>) {
  const requests: { url: string; init: RequestInit; body: Record<string, unknown> }[] = []
  const attempts: ProviderAttempt[] = []
  const replay = replayFetch(...steps)
  const model = createOpenRouterModel({ models: openRouterFixtureModels, observe: attempt => { attempts.push(attempt) },
    referer: 'https://waymark.example', title: 'Waymark',
    fetch: (url, init) => {
      requests.push({ url, init, body: JSON.parse(String(init.body)) })
      return replay(url, init)
    },
  })
  return { model, requests, attempts }
}

test('OpenRouter sends strict json_schema with require_parameters and reads usage and cost', async () => {
  const { model, requests, attempts } = adapter(openRouterTamsuiExtraction)
  assert.deepEqual(await model.generate({ ...input, images: ['https://example.test/n.webp', 'data:image/jpeg;base64,/9j/'] }), tamsui)

  const [{ url, init, body }] = requests
  assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions')
  assert.equal(init.method, 'POST')
  assert.ok(init.signal instanceof AbortSignal)
  const headers = new Headers(init.headers)
  assert.equal(headers.get('http-referer'), 'https://waymark.example')
  assert.equal(headers.get('x-openrouter-title'), 'Waymark')
  assert.equal(headers.has('authorization'), false, 'the injected fetch adds credentials, not the adapter')
  assert.deepEqual(body, {
    model: openRouterFixtureModels.extraction, max_tokens: 4096,
    messages: [
      { role: 'system', content: input.instruction },
      { role: 'user', content: [
        { type: 'text', text: input.text },
        { type: 'image_url', image_url: { url: 'https://example.test/n.webp' } },
        { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,/9j/' } },
      ] },
    ],
    response_format: { type: 'json_schema', json_schema: { name: 'waymark_extract', strict: true, schema } },
    provider: { require_parameters: true },
  })

  assert.equal(attempts[0].provider, 'openrouter')
  assert.equal(attempts[0].requestedModel, openRouterFixtureModels.extraction)
  assert.equal(attempts[0].model, 'fixture/extraction-model-20261101')
  assert.equal(attempts[0].httpStatus, 200)
  assert.deepEqual(attempts[0].usage, { inputTokens: 210, outputTokens: 48, cachedInputTokens: 64,
    cacheWriteInputTokens: undefined, costUsd: 0.000312 })
})

test('OpenRouter adds the web plugin only when asked and returns the answer with the pages it cited', async () => {
  const cited = (url: unknown, title?: unknown) => ({ type: 'url_citation', url_citation: { url, title, content: 'x', start_index: 0, end_index: 3 } })
  const reply = openRouterReply('m', tamsui)
  const withAnnotations = replayOpenRouter({ ...reply, choices: [{ ...reply.choices[0], message: { ...reply.choices[0].message, annotations: [
    cited('https://www.westjr.co.jp/timetable', 'JR West timetable'), cited('https://www.westjr.co.jp/timetable', 'again'),
    cited('javascript:alert(1)', 'bad'), cited('ftp://example.test/x', 'bad'), cited('not a url'), { type: 'other' }, cited(7),
    cited('https://inari.jp/en/', '  Fushimi   Inari  '), cited('https://c.test/', undefined), cited('https://d.test/'), cited('https://e.test/'), cited('https://f.test/'),
  ] } }] })
  const { model, requests } = adapter(withAnnotations, openRouterTamsuiExtraction, openRouterTamsuiExtraction)
  const web = await model.generate({ ...input, task: 'travel', web: true }) as { answer: unknown; citations: { title: string; url: string }[] }
  assert.deepEqual(web.answer, tamsui)
  assert.deepEqual(web.citations, [
    { title: 'JR West timetable', url: 'https://www.westjr.co.jp/timetable' }, { title: 'Fushimi Inari', url: 'https://inari.jp/en/' },
    { title: 'c.test', url: 'https://c.test/' }, { title: 'd.test', url: 'https://d.test/' }, { title: 'e.test', url: 'https://e.test/' }])
  assert.deepEqual(requests[0].body.plugins, [{ id: 'web', max_results: 5 }])
  assert.equal(requests[0].body.model, openRouterFixtureModels.extraction, 'travel uses the extraction model')
  assert.deepEqual(requests[0].body.response_format, { type: 'json_schema', json_schema: { name: 'waymark_travel', strict: true, schema } })
  assert.deepEqual(requests[0].body.provider, { require_parameters: true })

  // A web call whose reply carries no annotations has no citations; a call without the flag is unchanged: bare JSON and no plugin.
  assert.deepEqual(await model.generate({ ...input, task: 'travel', web: true }), { answer: tamsui, citations: [] })
  assert.equal('plugins' in requests[1].body, true)
  assert.deepEqual(await model.generate({ ...input, task: 'travel' }), tamsui)
  assert.equal('plugins' in requests[2].body, false)
})

test('OpenRouter uses the planning model for draft and revise', async () => {
  const { model, requests } = adapter(
    replayOpenRouter(openRouterReply('x', {})), replayOpenRouter(openRouterReply('x', {})), replayOpenRouter(openRouterReply('x', {})))
  for (const task of ['draft', 'revise', 'summarize'] as const) await model.generate({ ...input, task })
  assert.deepEqual(requests.map(request => request.body.model), [
    openRouterFixtureModels.planning, openRouterFixtureModels.planning, openRouterFixtureModels.extraction])
})

test('OpenRouter maps refusals, truncation, in-body errors, bad bodies and HTTP errors to ProviderError', async () => {
  const ok = openRouterReply('m', tamsui)
  const choice = ok.choices[0]
  const { model, attempts } = adapter(
    openRouterRefusal,
    replayOpenRouter({ ...ok, choices: [{ ...choice, finish_reason: 'length' }] }),
    replayOpenRouter({ ...ok, choices: [{ ...choice, finish_reason: 'error', error: { code: 502, message: 'upstream' } }] }),
    replayOpenRouter({ error: { code: 429, message: 'slow down' } }),
    replayOpenRouter({ ...ok, choices: [{ ...choice, message: { role: 'assistant', content: 'not JSON' } }] }),
    replayOpenRouter({ ...ok, choices: [{ ...choice, message: { role: 'assistant', content: null } }] }),
    replayOpenRouter({ ...ok, choices: [] }),
    openRouterRateLimited,
  )
  const expected: [string, number | undefined][] = [['refused', undefined], ['incomplete', undefined], ['http', 502],
    ['http', 429], ['invalid_response', undefined], ['invalid_response', undefined], ['invalid_response', undefined],
    ['http', 429]]
  for (const [reason, httpStatus] of expected) {
    await assert.rejects(model.generate(input), { code: 'UPSTREAM_UNAVAILABLE', reason, httpStatus })
  }
  assert.deepEqual(attempts.map(attempt => attempt.status === 'failed' && attempt.reason),
    ['refused', 'incomplete', 'http', 'http', 'invalid_response', 'invalid_response', 'invalid_response', 'http'])
  assert.equal(attempts[0].usage?.costUsd, 0.00005, 'a refusal is still billed and its cost is recorded')
})

test('OpenRouter reports transport failures and timeouts without leaking details', async () => {
  const transport = createOpenRouterModel({ models: openRouterFixtureModels,
    fetch: async () => { throw new Error('private request URL') } })
  const timeout = createOpenRouterModel({ models: openRouterFixtureModels,
    fetch: async () => { throw new DOMException('private request URL', 'TimeoutError') } })
  await assert.rejects(transport.generate(input), (err: unknown) =>
    err instanceof ProviderError && err.reason === 'transport' && !err.message.includes('private request URL'))
  await assert.rejects(timeout.generate(input), { reason: 'timeout' })
})

test('generateValidated returns valid output without extra calls', async () => {
  const { model, requests } = adapter(openRouterTamsuiExtraction)
  const result = await generateValidated({ model, input, validate: validateMentions })
  assert.deepEqual(result, { value: tamsui, repairs: 0, retries: 0 })
  assert.equal(requests.length, 1)
})

test('generateValidated makes one repair call that carries the validation errors', async () => {
  const { model, requests, attempts } = adapter(openRouterInvalidMentions, openRouterRepairedMentions)
  const result = await generateValidated({ model, input, validate: validateMentions })
  assert.deepEqual(result, { value: tamsui, repairs: 1, retries: 0 })
  assert.equal(requests.length, 2)
  const repairText = JSON.stringify(requests[1].body.messages)
  assert.ok(repairText.includes(input.text))
  assert.ok(repairText.includes('mentions[0].sourceIds must be an array'))
  assert.equal(JSON.stringify(requests[0].body.messages).includes('Validation errors'), false)
  assert.deepEqual(sumAttempts(attempts), {
    attempts: 2, failedAttempts: 0, inputTokens: 540, outputTokens: 78, cachedInputTokens: 0, cacheWriteInputTokens: 0,
    audioSeconds: 0, costUsd: 0.0002 + 0.00041, costUnknownAttempts: 0,
  })
})

test('generateValidated stops after a second validation failure or unparseable output', async () => {
  const first = adapter(openRouterInvalidMentions, openRouterInvalidMentions, openRouterTamsuiExtraction)
  await assert.rejects(generateValidated({ model: first.model, input, validate: validateMentions }),
    { code: 'UPSTREAM_UNAVAILABLE', reason: 'invalid_response', provider: 'openrouter' })
  assert.equal(first.requests.length, 2)

  const garbage = replayOpenRouter({ ...openRouterReply('m', {}),
    choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content: '{oops' } }] })
  const second = adapter(garbage, openRouterRepairedMentions)
  assert.equal((await generateValidated({ model: second.model, input, validate: validateMentions })).repairs, 1)
})

test('generateValidated retries a transient failure once, then gives up', async () => {
  const delays: number[] = []
  const sleep = async (ms: number) => { delays.push(ms) }
  const recovered = adapter(openRouterRateLimited, openRouterTamsuiExtraction)
  assert.deepEqual(await generateValidated({ model: recovered.model, input, validate: validateMentions, sleep }),
    { value: tamsui, repairs: 0, retries: 1 })
  assert.deepEqual(delays, [1000])

  const exhausted = adapter(openRouterRateLimited, replayOpenRouter({ error: { message: 'down' } }, 503), openRouterTamsuiExtraction)
  await assert.rejects(generateValidated({ model: exhausted.model, input, validate: validateMentions, sleep }),
    { code: 'UPSTREAM_UNAVAILABLE', reason: 'http', httpStatus: 503 })
  assert.equal(exhausted.requests.length, 2)

  const transport = createOpenRouterModel({ models: openRouterFixtureModels, fetch: async () => { throw new Error('x') } })
  await assert.rejects(generateValidated({ model: transport, input, validate: validateMentions, retryDelayMs: 0 }),
    { reason: 'transport' })
})

test('generateValidated does not retry refusals, client errors or incomplete output', async () => {
  for (const step of [openRouterRefusal, replayOpenRouter({ error: { code: 401, message: 'bad key' } }, 401)]) {
    const { model, requests } = adapter(step, openRouterTamsuiExtraction)
    await assert.rejects(generateValidated({ model, input, validate: validateMentions, retryDelayMs: 0 }),
      { code: 'UPSTREAM_UNAVAILABLE' })
    assert.equal(requests.length, 1)
  }
})

test('generateValidated allows one repair and one retry, never more than three calls', async () => {
  const { model, requests } = adapter(openRouterInvalidMentions, openRouterRateLimited, openRouterRepairedMentions)
  const result = await generateValidated({ model, input, validate: validateMentions, retryDelayMs: 0 })
  assert.deepEqual([result.repairs, result.retries, requests.length], [1, 1, 3])

  const capped = adapter(openRouterRateLimited, openRouterRateLimited, openRouterTamsuiExtraction)
  await assert.rejects(generateValidated({ model: capped.model, input, validate: validateMentions, retryDelayMs: 0 }),
    { reason: 'http', httpStatus: 429 })
  assert.equal(capped.requests.length, 2)
})

test('generateValidated works with the Anthropic adapter too', async () => {
  const replay = replayFetch(tamsuiExtraction)
  const model = createAnthropicModel({ models: fixtureModels, fetch: replay })
  assert.equal((await generateValidated({ model, input, validate: validateMentions, provider: 'anthropic' })).repairs, 0)
})

test('sumAttempts adds tokens and reported costs and flags attempts with unknown cost', async () => {
  const { model, attempts } = adapter(openRouterTamsuiExtraction, openRouterNoCost, openRouterRateLimited)
  await model.generate(input)
  await model.generate(input)
  await assert.rejects(model.generate(input))
  assert.deepEqual(sumAttempts(attempts), {
    attempts: 3, failedAttempts: 1, inputTokens: 420, outputTokens: 96, cachedInputTokens: 64, cacheWriteInputTokens: 0,
    audioSeconds: 0, costUsd: 0.000312, costUnknownAttempts: 1,
  })
  assert.equal(sumAttempts([]).costUsd, 0)
})

test('transcription defaults to OpenRouter, reports cost and still works against OpenAI by URL', async () => {
  const urls: string[] = []
  const attempts: ProviderAttempt[] = []
  const observe = (attempt: ProviderAttempt) => { attempts.push(attempt) }
  const wrap = (replay: ReturnType<typeof replayFetch>) => (url: string, init: RequestInit) => { urls.push(url); return replay(url, init) }

  const openrouter = createWhisperTranscription({ model: 'fixture/stt-model', observe, fetch: wrap(replayFetch(openRouterTranscript)) })
  assert.deepEqual(await openrouter.transcribe({ sourceId: 'm1', audio: waveSample() }),
    { sourceId: 'm1', text: '我們去淡水老街吃午餐吧。' })
  assert.deepEqual(attempts[0].usage, { audioSeconds: 2, inputTokens: 83, outputTokens: 30, costUsd: 0.000508 })

  const openai = createWhisperTranscription({ model: 'whisper-1', url: OPENAI_TRANSCRIPTIONS_URL,
    fetch: wrap(replayFetch(openAiTranscript)) })
  assert.equal((await openai.transcribe({ sourceId: 'm1', audio: waveSample() })).text, '我們去淡水老街吃午餐吧。')
  assert.deepEqual(urls, ['https://openrouter.ai/api/v1/audio/transcriptions', 'https://api.openai.com/v1/audio/transcriptions'])
})
