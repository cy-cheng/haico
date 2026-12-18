export type ProviderFetch = (url: string, init: RequestInit) => Promise<Response>

export type ModelOperation = 'extract' | 'ground' | 'summarize' | 'draft' | 'revise' | 'interpret' | 'travel' | 'suggest'

export type ProviderOperation =
  | { provider: 'openrouter' | 'anthropic'; operation: ModelOperation; requestedModel: string }
  | { provider: 'whisper'; operation: 'transcribe'; requestedModel: string; sourceId: string }
  | { provider: 'google_places'; operation: 'search' | 'facts' | 'photo' }
  | { provider: 'google_routes'; operation: 'compute' }

export type Failure = 'transport' | 'timeout' | 'http' | 'invalid_response' | 'refused' | 'incomplete'
  | 'missing_audio' | 'unsupported_audio' | 'no_speech'

/**
 * Provider-neutral usage for one attempt. A field is left undefined when the provider did not report it.
 * `costUsd` is only ever copied from the provider's own report, never estimated from a price list.
 */
export type Usage = {
  inputTokens?: number
  outputTokens?: number
  /** Prompt tokens served from the provider's cache (Anthropic cache_read, OpenRouter cached_tokens). */
  cachedInputTokens?: number
  /** Prompt tokens written to the cache (Anthropic cache_creation, OpenRouter cache_write_tokens). */
  cacheWriteInputTokens?: number
  audioSeconds?: number
  costUsd?: number
}

export type AttemptDetails = { httpStatus?: number; model?: string; usage?: Usage }

export type ProviderAttempt = ProviderOperation & AttemptDetails & { durationMs: number } &
  ({ status: 'ok' } | { status: 'failed'; reason: Failure })

export type ObserveProvider = (attempt: ProviderAttempt) => void | Promise<void>

const descriptions: Record<Failure, string> = {
  transport: 'could not be reached',
  timeout: 'did not respond before the deadline',
  http: 'rejected the request',
  invalid_response: 'returned an invalid response',
  refused: 'refused to generate a result',
  incomplete: 'did not finish generating a result',
  missing_audio: 'received no audio data',
  unsupported_audio: 'received an unsupported audio format',
  no_speech: 'returned no transcript',
}

export class ProviderError extends Error {
  readonly code: 'UPSTREAM_UNAVAILABLE' | 'MEDIA_UNAVAILABLE'

  constructor(readonly provider: ProviderOperation['provider'], readonly reason: Failure, readonly httpStatus?: number) {
    super(`${provider} ${descriptions[reason]}${httpStatus === undefined ? '' : ` (HTTP ${httpStatus})`}`)
    this.name = 'ProviderError'
    this.code = reason === 'missing_audio' || reason === 'unsupported_audio' || reason === 'no_speech'
      ? 'MEDIA_UNAVAILABLE'
      : 'UPSTREAM_UNAVAILABLE'
  }
}

export function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}

export function nonNegativeNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

export async function providerAttempt<T>(
  operation: ProviderOperation,
  observe: ObserveProvider | undefined,
  run: (details: AttemptDetails) => Promise<T>,
): Promise<T> {
  const start = performance.now()
  const details: AttemptDetails = {}
  const report = (result: { status: 'ok' } | { status: 'failed'; reason: Failure }) => {
    try {
      void Promise.resolve(observe?.({ ...operation, ...details, ...result, durationMs: performance.now() - start }))
        .catch(() => {})
    } catch {
      // Telemetry must not change the outcome of a provider call.
    }
  }

  try {
    const result = await run(details)
    report({ status: 'ok' })
    return result
  } catch (error) {
    const failure = error instanceof ProviderError ? error : new ProviderError(operation.provider, 'invalid_response')
    report({ status: 'failed', reason: failure.reason })
    throw failure
  }
}

/**
 * Bounded retry of transport-level failures for one provider call. Opt-in per adapter: a call that never reaches the provider (network
 * error, reset, timeout) or that the provider answers with 429/502/503/504 is tried again after each delay. 4xx errors, refusals and
 * invalid output are never retried here (invalid output has its own repair loop in `generateValidated`).
 * `maxTotalMs` keeps the whole call bounded: no retry starts once the next one would end past that time since the first try began.
 */
export type RetryOptions = { delaysMs: readonly number[]; maxTotalMs?: number; sleep?: (ms: number) => Promise<void> }

/** Two retries, after 0.5 s and 1.5 s, and none once 30 s have passed. Used by the server's real adapters. */
export const transientRetry: RetryOptions = { delaysMs: [500, 1500], maxTotalMs: 30_000 }

const retryableHttp = new Set([429, 502, 503, 504])

export function isTransportFailure(error: unknown): boolean {
  return error instanceof ProviderError
    && (error.reason === 'transport' || error.reason === 'timeout' || (error.reason === 'http' && retryableHttp.has(error.httpStatus ?? 0)))
}

/**
 * Runs `attempt` (a whole `providerAttempt`, so every try is observed and counted as its own attempt) and retries transport failures.
 * The last error is thrown unchanged when the retries are used up.
 */
export async function withRetry<T>(retry: RetryOptions | undefined, attempt: () => Promise<T>): Promise<T> {
  const start = performance.now()
  const sleep = retry?.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)))
  for (let tried = 0;; tried++) {
    try {
      return await attempt()
    } catch (error) {
      const delay = retry?.delaysMs[tried]
      if (delay === undefined || !isTransportFailure(error) || performance.now() - start + delay > (retry?.maxTotalMs ?? Infinity)) throw error
      await sleep(delay)
    }
  }
}

export async function fetchProviderJson(
  provider: ProviderOperation['provider'], fetch: ProviderFetch, url: string, init: RequestInit, details: AttemptDetails,
): Promise<unknown> {
  let response: Response
  try {
    response = await fetch(url, init)
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')
    throw new ProviderError(provider, timedOut ? 'timeout' : 'transport')
  }
  details.httpStatus = response.status
  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    throw new ProviderError(provider, 'http', response.status)
  }
  try {
    return await response.json() as unknown
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')
    throw new ProviderError(provider, timedOut ? 'timeout' : 'invalid_response', response.status)
  }
}

export type UsageTotals = {
  attempts: number
  failedAttempts: number
  inputTokens: number
  outputTokens: number
  cachedInputTokens: number
  cacheWriteInputTokens: number
  audioSeconds: number
  /** Sum of the costs the providers reported. Never includes a guess for attempts without a reported cost. */
  costUsd: number
  /** Attempts that reached the provider (HTTP 200) but reported no cost. When above 0, `costUsd` is a lower bound. */
  costUnknownAttempts: number
}

/**
 * Sums observed attempts, for example every attempt recorded for one trip. Filter by `provider` first to keep
 * OpenRouter, transcription and Places apart.
 */
export function sumAttempts(attempts: readonly ProviderAttempt[]): UsageTotals {
  const totals: UsageTotals = {
    attempts: 0, failedAttempts: 0, inputTokens: 0, outputTokens: 0, cachedInputTokens: 0,
    cacheWriteInputTokens: 0, audioSeconds: 0, costUsd: 0, costUnknownAttempts: 0,
  }
  for (const attempt of attempts) {
    totals.attempts++
    if (attempt.status === 'failed') totals.failedAttempts++
    const usage = attempt.usage
    totals.inputTokens += usage?.inputTokens ?? 0
    totals.outputTokens += usage?.outputTokens ?? 0
    totals.cachedInputTokens += usage?.cachedInputTokens ?? 0
    totals.cacheWriteInputTokens += usage?.cacheWriteInputTokens ?? 0
    totals.audioSeconds += usage?.audioSeconds ?? 0
    if (usage?.costUsd !== undefined) totals.costUsd += usage.costUsd
    else if (attempt.httpStatus === 200) totals.costUnknownAttempts++
  }
  return totals
}
