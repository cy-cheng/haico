import type { ModelPort } from '@waymark/contracts'
import { ProviderError } from './provider.js'

export type GenerateInput = Parameters<ModelPort['generate']>[0]
export type Validation<T> = { ok: true; value: T } | { ok: false; errors: string[] }
export type Validator<T> = (output: unknown) => Validation<T>

export type ValidatedResult<T> = {
  value: T
  /** 1 when the first output failed validation and the repair call produced the result. */
  repairs: 0 | 1
  /** 1 when a transient failure was retried. */
  retries: 0 | 1
}

const retryableStatus = (status: number | undefined) => status === 408 || status === 429 || (status !== undefined && status >= 500)

function isTransient(error: ProviderError) {
  return error.reason === 'timeout' || error.reason === 'transport' || (error.reason === 'http' && retryableStatus(error.httpStatus))
}

/**
 * Calls `model.generate`, then the caller's validator.
 * - Validation failure (or unparseable model JSON): at most one repair call that appends the errors to the text.
 * - Transient failure (timeout, transport, HTTP 408, 429, 5xx): at most one retry in total across the whole call.
 * So there are at most three model calls. Anything else, or a second failure, throws `ProviderError`
 * (`UPSTREAM_UNAVAILABLE`); a second validation failure throws reason `invalid_response`. Nothing partial is returned.
 * Refusals and incomplete outputs are not retried.
 */
export async function generateValidated<T>({ model, input, validate, retryDelayMs = 1000, sleep = defaultSleep, provider = 'openrouter' }: {
  model: ModelPort
  input: GenerateInput
  validate: Validator<T>
  retryDelayMs?: number
  sleep?: (ms: number) => Promise<void>
  /** Provider named on the final error when the output stays invalid. */
  provider?: ProviderError['provider']
}): Promise<ValidatedResult<T>> {
  let retries: 0 | 1 = 0
  let repairs: 0 | 1 = 0
  let current = input

  for (;;) {
    let output: unknown
    let failure: string[] | undefined
    try {
      output = await model.generate(current)
    } catch (error) {
      if (!(error instanceof ProviderError)) throw error
      if (isTransient(error)) {
        if (retries === 1) throw error
        retries = 1
        await sleep(retryDelayMs)
        continue
      }
      if (error.reason !== 'invalid_response' || (error.httpStatus !== undefined && error.httpStatus !== 200)) throw error
      failure = ['The response was not valid JSON.']
    }

    if (failure === undefined) {
      const result = validate(output)
      if (result.ok) return { value: result.value, repairs, retries }
      failure = result.errors
    }

    if (repairs === 1) throw new ProviderError(provider, 'invalid_response')
    repairs = 1
    current = { ...input, text: repairText(input.text, failure, output) }
  }
}

function repairText(text: string, errors: string[], previous: unknown) {
  const shown = previous === undefined ? undefined : JSON.stringify(previous)?.slice(0, 4000)
  return [
    text,
    '',
    'Your previous answer failed validation. Fix every error below and answer again with JSON that matches the schema.',
    ...(shown ? ['Previous answer:', shown] : []),
    'Validation errors:',
    ...errors.map(message => `- ${message}`),
  ].join('\n')
}

function defaultSleep(ms: number) {
  return ms > 0 ? new Promise<void>(resolve => setTimeout(resolve, ms)) : Promise.resolve()
}
