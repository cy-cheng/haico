import type { ModelPort } from '@waymark/contracts'
import { fetchProviderJson, nonNegativeNumber, ProviderError, providerAttempt, record, withRetry } from './provider.js'
import type { AttemptDetails, ObserveProvider, ProviderFetch, RetryOptions } from './provider.js'

export const OPENROUTER_CHAT_URL = 'https://openrouter.ai/api/v1/chat/completions'

// OpenRouter's web plugin searches once and hands the model this many results. The pages the answer used come back as annotations.
const maxWebResults = 5
export type Citation = { title: string; url: string }

/**
 * Chat adapter for extract, ground, summarize, draft and revise. The server injects `fetch`, which adds the
 * `Authorization: Bearer` header, and both model IDs. This module never reads the environment.
 * It returns the parsed JSON as `unknown`; callers validate it (see `generateValidated`).
 */
export function createOpenRouterModel({ fetch, models, maxTokens = 4096, timeoutMs = 60_000, referer, title, observe, retry }: {
  fetch: ProviderFetch
  models: { extraction: string; planning: string }
  maxTokens?: number
  /** Deadline for one attempt, including reading the body. */
  timeoutMs?: number
  /** Optional app attribution, sent as `HTTP-Referer` and `X-OpenRouter-Title`. */
  referer?: string
  title?: string
  observe?: ObserveProvider
  /** Retries transport failures (each try is observed separately). Off when omitted. */
  retry?: RetryOptions
}): ModelPort {
  return {
    generate(input) {
      const model = input.task === 'draft' || input.task === 'revise' || input.task === 'suggest' ? models.planning : models.extraction
      return withRetry(retry, () => providerAttempt({ provider: 'openrouter', operation: input.task, requestedModel: model }, observe,
        async (details) => {
          const headers: Record<string, string> = { 'content-type': 'application/json' }
          if (referer) headers['HTTP-Referer'] = referer
          if (title) headers['X-OpenRouter-Title'] = title
          const payload = record(await fetchProviderJson('openrouter', fetch, OPENROUTER_CHAT_URL, {
            method: 'POST',
            headers,
            signal: AbortSignal.timeout(timeoutMs),
            body: JSON.stringify({
              model,
              max_tokens: maxTokens,
              ...(input.web && { plugins: [{ id: 'web', max_results: maxWebResults }] }),
              messages: [
                { role: 'system', content: input.instruction },
                { role: 'user', content: [
                  { type: 'text', text: input.text },
                  ...(input.images ?? []).map(url => ({ type: 'image_url', image_url: { url } })),
                ] },
              ],
              response_format: {
                type: 'json_schema',
                json_schema: { name: `waymark_${input.task}`, strict: true, schema: input.jsonSchema },
              },
              provider: { require_parameters: true },
            }),
          }, details))

          readDetails(payload, details)
          const answer = parseCompletion(payload)
          return input.web ? { answer, citations: parseCitations(payload) } : answer
        }))
    },
  }
}

function readDetails(payload: Record<string, unknown> | undefined, details: AttemptDetails) {
  if (typeof payload?.model === 'string') details.model = payload.model
  const usage = record(payload?.usage)
  if (!usage) return
  const prompt = record(usage.prompt_tokens_details)
  details.usage = {
    inputTokens: nonNegativeNumber(usage.prompt_tokens),
    outputTokens: nonNegativeNumber(usage.completion_tokens),
    cachedInputTokens: nonNegativeNumber(prompt?.cached_tokens),
    cacheWriteInputTokens: nonNegativeNumber(prompt?.cache_write_tokens),
    // OpenRouter bills in credits, which are denominated in US dollars. `null` or a missing field stays unknown.
    costUsd: nonNegativeNumber(usage.cost),
  }
}

function parseCompletion(payload: Record<string, unknown> | undefined): unknown {
  if (!payload) throw new ProviderError('openrouter', 'invalid_response')
  const choice = Array.isArray(payload.choices) ? record(payload.choices[0]) : undefined
  // Errors during generation can arrive with HTTP 200, at the top level or on the choice.
  const error = record(payload.error) ?? record(choice?.error)
  if (error) {
    throw new ProviderError('openrouter', 'http', typeof error.code === 'number' ? error.code : undefined)
  }
  if (!choice) throw new ProviderError('openrouter', 'invalid_response')

  const message = record(choice.message)
  const refusal = message?.refusal
  if (choice.finish_reason === 'content_filter' || (typeof refusal === 'string' && refusal.length > 0)) {
    throw new ProviderError('openrouter', 'refused')
  }
  if (choice.finish_reason === 'length' || choice.finish_reason === 'error') {
    throw new ProviderError('openrouter', 'incomplete')
  }
  if (choice.finish_reason === 'tool_calls' || typeof message?.content !== 'string') {
    throw new ProviderError('openrouter', 'invalid_response')
  }
  try {
    return JSON.parse(message.content) as unknown
  } catch {
    throw new ProviderError('openrouter', 'invalid_response')
  }
}

/**
 * The pages a web-assisted answer cited: `choices[0].message.annotations` entries of type `url_citation`. Deduplicated by URL, at most 5,
 * http(s) only. Taken from the annotations and never from the model's own text, which the model may fill with links of its own.
 */
function parseCitations(payload: Record<string, unknown> | undefined): Citation[] {
  const choice = Array.isArray(payload?.choices) ? record(payload.choices[0]) : undefined
  const annotations = record(choice?.message)?.annotations
  const found = new Map<string, Citation>()
  for (const annotation of Array.isArray(annotations) ? annotations : []) {
    const entry = record(annotation)
    const cite = entry?.type === 'url_citation' ? record(entry.url_citation) : undefined
    if (typeof cite?.url !== 'string') continue
    let url: URL
    try { url = new URL(cite.url) } catch { continue }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') continue
    if (found.has(url.href)) continue
    const title = typeof cite.title === 'string' ? cite.title.replace(/\s+/g, ' ').trim().slice(0, 200) : ''
    found.set(url.href, { title: title || url.hostname, url: url.href })
    if (found.size === maxWebResults) break
  }
  return [...found.values()]
}
