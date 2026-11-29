import type { DraftResult } from '@waymark/contracts'
import { ANTHROPIC_MESSAGES_URL } from './anthropic.js'
import { OPENROUTER_CHAT_URL } from './openrouter.js'
import type { ProviderFetch } from './provider.js'
import { OPENAI_TRANSCRIPTIONS_URL, TRANSCRIPTIONS_URL } from './whisper.js'

export type ReplayStep = { url: string; method: string; body: unknown; status?: number }

export function replayFetch(...steps: ReplayStep[]): ProviderFetch {
  let position = 0
  return async (url, { method = 'GET' }) => {
    const step = steps[position]
    if (url !== step?.url || method !== step.method) {
      throw new Error(`Unexpected request for provider replay at step ${position + 1}`)
    }
    position++
    return Response.json(step.body, { status: step.status ?? 200 })
  }
}

export const fixtureModels = { extraction: 'claude-haiku-4-5', planning: 'claude-sonnet-4-6' }

export function anthropicReply(model: string, output: unknown) {
  return {
    id: 'msg_waymark_fixture', type: 'message', role: 'assistant', model,
    content: [{ type: 'text', text: JSON.stringify(output), citations: null }],
    stop_reason: 'end_turn', stop_sequence: null,
    usage: { input_tokens: 105, output_tokens: 52, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  }
}

export function replayAnthropic(body: unknown, status?: number): ReplayStep {
  return { url: ANTHROPIC_MESSAGES_URL, method: 'POST', body, status }
}

export function replayWhisper(body: unknown, status?: number, url = TRANSCRIPTIONS_URL): ReplayStep {
  return { url, method: 'POST', body, status }
}

// OpenRouter chat. These are placeholder IDs for replay only, not recommendations or real model names.
export const openRouterFixtureModels = { extraction: 'fixture/extraction-model', planning: 'fixture/planning-model' }

export function openRouterReply(model: string, output: unknown, usage: Record<string, unknown> = openRouterUsage) {
  return {
    id: 'gen-waymark-fixture', object: 'chat.completion', created: 1_790_000_000, model,
    choices: [{ index: 0, finish_reason: 'stop', native_finish_reason: 'stop',
      message: { role: 'assistant', content: JSON.stringify(output), refusal: null } }],
    usage,
  }
}

export const openRouterUsage = {
  prompt_tokens: 210, completion_tokens: 48, total_tokens: 258,
  prompt_tokens_details: { cached_tokens: 64 }, cost: 0.000312, is_byok: false,
}

export function replayOpenRouter(body: unknown, status?: number): ReplayStep {
  return { url: OPENROUTER_CHAT_URL, method: 'POST', body, status }
}

const tamsuiMentions = { mentions: [{ label: 'Tamsui Old Street', city: 'New Taipei', sourceIds: ['m1', 'ky1'] }] }
const returnedModel = 'fixture/extraction-model-20261101'

/** Valid structured output, with the cost the provider reported in `usage.cost`. */
export const openRouterTamsuiExtraction = replayOpenRouter(openRouterReply(returnedModel, tamsuiMentions))

/** Plausible JSON that violates the schema (a string where an array of source IDs is required). */
export const openRouterInvalidMentions = replayOpenRouter(openRouterReply(returnedModel,
  { mentions: [{ label: 'Tamsui Old Street', city: 'New Taipei', sourceIds: 'm1' }] },
  { prompt_tokens: 210, completion_tokens: 30, total_tokens: 240, cost: 0.0002 }))

export const openRouterRepairedMentions = replayOpenRouter(openRouterReply(returnedModel, tamsuiMentions,
  { prompt_tokens: 330, completion_tokens: 48, total_tokens: 378, cost: 0.00041 }))

export const openRouterRefusal = replayOpenRouter({
  id: 'gen-waymark-fixture', object: 'chat.completion', model: returnedModel,
  choices: [{ index: 0, finish_reason: 'content_filter',
    message: { role: 'assistant', content: null, refusal: 'I cannot help with that.' } }],
  usage: { prompt_tokens: 210, completion_tokens: 6, total_tokens: 216, cost: 0.00005 },
})

export const openRouterRateLimited = replayOpenRouter({ error: { code: 429, message: 'Rate limit exceeded' } }, 429)

/** Usage without a cost, as a provider that does not report one would return it. */
export const openRouterNoCost = replayOpenRouter(openRouterReply(returnedModel, tamsuiMentions,
  { prompt_tokens: 210, completion_tokens: 48, total_tokens: 258 }))

export const openRouterTranscript = replayWhisper({ text: ' 我們去淡水老街吃午餐吧。 ',
  usage: { seconds: 2, input_tokens: 83, output_tokens: 30, total_tokens: 113, cost: 0.000508 } })

export const openAiTranscript = replayWhisper({ text: ' 我們去淡水老街吃午餐吧。 ', usage: { type: 'duration', seconds: 2 } },
  undefined, OPENAI_TRANSCRIPTIONS_URL)

// Synthetic wire responses. The text and source IDs match the milestone scenarios, not live recordings.
export const tamsuiExtraction = replayAnthropic(anthropicReply('claude-haiku-4-5-20251001', {
  mentions: [{ label: 'Tamsui Old Street', city: 'New Taipei', sourceIds: ['m1', 'ky1'] }],
}))

export const riversideExtraction = replayAnthropic(anthropicReply('claude-haiku-4-5-20251001', {
  mentions: [{ label: 'Riverside café', city: null, sourceIds: ['riverside-share'] }],
}))

export const dadaochengRevision = replayAnthropic(anthropicReply(fixtureModels.planning, {
  kind: 'patch',
  changes: [
    { kind: 'add_stop', date: '2026-11-21', candidateId: 'bopiliao',
      start: '2026-11-21T14:00:00+08:00', end: '2026-11-21T14:40:00+08:00' },
    { kind: 'add_stop', date: '2026-11-21', candidateId: 'dihua',
      start: '2026-11-21T15:00:00+08:00', end: '2026-11-21T15:45:00+08:00' },
  ],
  sourceIds: ['ky1'], warnings: [],
} satisfies DraftResult))

export const taipeiRevision = replayAnthropic(anthropicReply(fixtureModels.planning, {
  kind: 'patch', changes: [
    { kind: 'retime_day', date: '2026-11-22', departAt: '2026-11-22T11:00:00+08:00' },
    { kind: 'remove_stop', stopId: 'sMemorial' },
  ],
  sourceIds: ['m3'], warnings: [],
} satisfies DraftResult))

export const tamsuiTranscript = replayWhisper({ text: ' 我們去淡水老街吃午餐吧。 ', usage: { type: 'duration', seconds: 2 } })
export const silentTranscript = replayWhisper({ text: '   ' })
export const transcriptionUnavailable = replayWhisper({ error: { message: 'Service unavailable' } }, 503)

export function waveSample(): Uint8Array {
  return Uint8Array.of(
    82, 73, 70, 70, 38, 0, 0, 0, 87, 65, 86, 69, 102, 109, 116, 32, 16, 0, 0, 0,
    1, 0, 1, 0, 128, 62, 0, 0, 0, 125, 0, 0, 2, 0, 16, 0, 100, 97, 116, 97, 2, 0, 0, 0, 0, 0,
  )
}
